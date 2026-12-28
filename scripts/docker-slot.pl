#!/usr/bin/env perl
# Machine-wide Docker smoke slot pool (T-123, partial promotion of B-107).
#
# Usage: scripts/docker-slot.pl <command> [args...]
#
# Takes one of S machine-wide slots, sets WARDBOARD_DOCKER_SLOT_HELD=1, then
# execs `<command> [args...]`, so parallel worktrees do not thrash Docker
# builds simultaneously. When every slot is busy it waits, retrying all slots
# once a second.
#
# The lock is an flock on a slot file in a shared directory. The slot's
# descriptor survives exec, so the command itself holds the lock and the OS
# releases it when the command exits or is killed. Slot files are never
# truncated or deleted.
#
# Environment:
#   WARDBOARD_DOCKER_SLOTS     number of slots S (default 1)
#   WARDBOARD_DOCKER_SLOT_DIR  lock directory (default /tmp/wardboard-docker-slots;
#                              deliberately not $TMPDIR, which differs per session)
use strict;
use warnings;
use Errno qw(EEXIST);
use Fcntl qw(:flock O_RDWR O_CREAT);

my $prog = 'docker-slot';

sub fail {
    my ($status, $message) = @_;
    print STDERR "$prog: $message\n";
    exit $status;
}

if (!@ARGV) {
    fail(2, "usage: scripts/docker-slot.pl <command> [args...]\n"
        . "Runs <command> [args...] while holding one of the machine-wide Docker smoke slots.");
}

sub positive_int {
    my ($name, $default) = @_;
    my $value = $ENV{$name};
    return $default if !defined $value;
    fail(2, "$name must be a positive integer, got '$value'") if $value !~ /\A[1-9][0-9]*\z/;
    return $value + 0;
}

my $slots = positive_int('WARDBOARD_DOCKER_SLOTS', 1);
my $dir   = $ENV{WARDBOARD_DOCKER_SLOT_DIR} // '/tmp/wardboard-docker-slots';

if (!mkdir $dir) {
    # Another wrapper creating it at the same moment is fine.
    fail(1, "cannot create $dir: $!") if $! != EEXIST || !-d $dir;
}

# Perl marks descriptors above $^F close-on-exec when it opens them. Raise it
# so the slot descriptor survives exec and the command holds the lock.
$^F = 1_000_000;

# Open every slot file (creating any that are missing), keep the first one
# whose non-blocking flock succeeds and close the others.
sub try_slots {
    my @handles;
    for my $i (0 .. $slots - 1) {
        my $path = "$dir/slot-$i";
        sysopen(my $fh, $path, O_RDWR | O_CREAT) or fail(1, "cannot open $path: $!");
        push @handles, $fh;
    }
    my ($slot, $held);
    for my $i (0 .. $#handles) {
        if (!defined $held && flock($handles[$i], LOCK_EX | LOCK_NB)) {
            ($slot, $held) = ($i, $handles[$i]);
        } else {
            close $handles[$i];
        }
    }
    return ($slot, $held);
}

my ($slot, $fh) = try_slots();
if (!defined $slot) {
    print STDERR "$prog: all $slots slots busy, waiting\n";
    until (defined $slot) {
        sleep 1;
        ($slot, $fh) = try_slots();
    }
}

print STDERR "$prog: slot $slot acquired\n";
$ENV{WARDBOARD_DOCKER_SLOT_HELD} = '1';
{ no warnings 'exec'; exec { $ARGV[0] } @ARGV; }
fail(127, "cannot run $ARGV[0]: $!");
