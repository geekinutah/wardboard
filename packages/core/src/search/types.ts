import type {
  AssignmentId,
  BoardGroupId,
  BoardId,
  CallingGroupId,
  MemberId,
  PositionId,
  TagId,
} from '../model/ids.ts';
import type { AssignmentOrigin, Board, MemberCategory } from '../model/types.ts';

export interface SearchFilters {
  readonly vacant?: boolean;
  readonly noCalling?: boolean;
  readonly category?: MemberCategory;
  readonly tagIds?: readonly TagId[];
}

export interface SearchInput {
  readonly query: string;
  readonly boards: readonly Board[];
  readonly filters?: SearchFilters;
}

export interface PersonResult {
  readonly memberId: MemberId;
  /** Fixed order: name, tag, external_calling. No duplicates. */
  readonly matchedOn: readonly ('name' | 'tag' | 'external_calling')[];
  readonly placements: readonly {
    readonly boardId: BoardId;
    readonly positionId: PositionId;
    readonly assignmentId: AssignmentId;
    readonly title: string;
  }[];
  /** Scoped boards where the member is in the dugout. */
  readonly dugout: readonly { readonly boardId: BoardId; readonly explicit: boolean }[];
}

export interface CallingResult {
  readonly boardId: BoardId;
  readonly assignmentId: AssignmentId;
  readonly title: string;
  readonly origin: AssignmentOrigin;
  readonly callingGroupId: CallingGroupId;
  readonly boardGroupId: BoardGroupId;
  readonly positions: readonly {
    readonly positionId: PositionId;
    readonly occupantId: MemberId | null;
    readonly occupantRemoved: boolean;
  }[];
  readonly vacantCount: number;
}

export interface TagSearchResult {
  readonly tagId: TagId;
  readonly name: string;
  readonly memberIds: readonly MemberId[];
}

export interface GroupResult {
  readonly boardId: BoardId;
  readonly kind: 'boardGroup' | 'callingGroup';
  readonly id: BoardGroupId | CallingGroupId;
  readonly name: string;
  /** Enabled assignments in the group and its descendants. */
  readonly positionCount: number;
  readonly vacantCount: number;
}

export interface SearchResults {
  readonly people: readonly PersonResult[];
  readonly callings: readonly CallingResult[];
  readonly tags: readonly TagSearchResult[];
  readonly groups: readonly GroupResult[];
}
