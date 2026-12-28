import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ConfigError, parseConfig, startServer, type Config, type StartServerOptions } from './index.ts';

type LoadedCollector = NonNullable<StartServerOptions['photoCollector']>;

/** The repository root: this file lives in `<repo>/apps/server/src/`. */
const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');

/** A variable specifier keeps the collector's DOM types out of the server typecheck. */
const COLLECTOR_PACKAGE = '@wardboard/collector';
const directoryConfigPath = path.join(repoRoot, 'tools', 'collector', 'config', 'directory.json');

type CollectorModule = {
  collect: LoadedCollector['collect'];
  loadConfig: (file: string) => Promise<LoadedCollector['config']>;
};

function isCollectorModule(value: unknown): value is CollectorModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'collect' in value &&
    typeof value.collect === 'function' &&
    'loadConfig' in value &&
    typeof value.loadConfig === 'function'
  );
}

export async function loadPhotoCollector(
  options: {
    importModule?: (specifier: string) => Promise<unknown>;
    configPath?: string;
  } = {},
): Promise<LoadedCollector> {
  const importModule =
    options.importModule ??
    (async (specifier: string): Promise<unknown> => (await import(specifier)) as unknown);
  const configPath = options.configPath ?? directoryConfigPath;
  let loaded: unknown;
  try {
    loaded = await importModule(COLLECTOR_PACKAGE);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1 requires ${COLLECTOR_PACKAGE} to be installed (${detail}). Unset WARDBOARD_ENABLE_PHOTO_COLLECTOR to run without server-side photo collection.`,
      { cause: error },
    );
  }
  if (!isCollectorModule(loaded)) {
    throw new Error(
      `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1 could not load ${COLLECTOR_PACKAGE} (missing collect/loadConfig exports). Unset WARDBOARD_ENABLE_PHOTO_COLLECTOR to run without server-side photo collection.`,
    );
  }
  try {
    return { collect: loaded.collect, config: await loaded.loadConfig(configPath) };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `WARDBOARD_ENABLE_PHOTO_COLLECTOR=1 failed to load collector config at ${configPath} (${detail}).`,
      { cause: error },
    );
  }
}

export async function resolveServerOptions(
  config: Config,
  loader: () => Promise<LoadedCollector> = loadPhotoCollector,
): Promise<StartServerOptions | undefined> {
  if (!config.enablePhotoCollector) return undefined;
  return { photoCollector: await loader() };
}

function isRunDirectly(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  let config;
  try {
    config = parseConfig(process.env);
  } catch (error: unknown) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const serverOptions = await resolveServerOptions(config);
  const running = await startServer(config, serverOptions);
  if (config.initialAdminLogin === undefined && !running.hasActiveAdmin) {
    console.error('no admin: set WARDBOARD_INITIAL_ADMIN_LOGIN');
  }
  console.log(running.url);

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void running.close().then(
      () => {
        process.exit(0);
      },
      () => {
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (isRunDirectly()) {
  try {
    await main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : 'Server failed to start');
    process.exit(1);
  }
}
