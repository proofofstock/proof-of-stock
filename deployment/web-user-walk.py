#!/usr/bin/env python3
# deployment/web-user-walk.py: change owners and modes in one directory tree for web-user.sh, never by path.
#
#   python3 -I web-user-walk.py TOP [--map FROM=TO]... [--top-mode OCTAL] [--dir-mode OCTAL] [--file-mode OCTAL]
#   python3 -I web-user-walk.py TOP --list
#
# FROM and TO are user:group (names or numbers). Each directory and each regular file with one name whose owner pair is
# a FROM is given the TO; one with any other owner is left as it is and named (LEFT). FROM may be '*', any owner: only
# for a tree just restored from a backup (deployment/BACKUP.md), where the owners are the old host's numbers. --top-mode
# sets TOP's mode, --dir-mode that of every directory under it, --file-mode that of every regular file under it; each
# only where the owner pair (after the map) is one of the TO pairs, so a file of root or of anyone else is never
# changed. --list changes nothing and names only the strays.
#
# ⚠ WHY NOT find, chown -R OR chmod (pre-merge review of #702). Those check an entry and then act on its PATH, and the
#   kernel resolves the path again: a pos process still running can, in between, put a symbolic link in place of a
#   directory on that path (pos owns the directories it shares), and root would chmod or chown whatever the link names:
#   /usr/bin/sudo, /etc/passwd, a file of another user. Here nothing is ever done by path below TOP:
#   - TOP is opened from its parent, which must be root's and writable by nobody else (so its entry cannot be swapped);
#   - every entry is opened relative to its directory's open descriptor (openat), O_NOFOLLOW, and the descriptor's own
#     fstat decides: a directory on the same filesystem, or a regular file with one name, the same inode the listing
#     saw. Anything else (a link, a fifo, a socket, a device, a second name, a mount, an entry swapped meanwhile) is a
#     STRAY: named, never opened for writing, never changed;
#   - the change is fchown/fchmod on that descriptor: whatever happens to the names meanwhile, it reaches that inode
#     and no other.
#   A file is opened O_NONBLOCK and O_NOCTTY, so an entry swapped for a fifo between the listing and the open cannot
#   hang the walk (it is then refused by its fstat).
# ⚠ THE BOUNDARY IS THE OWNER PAIR, NOT THE LINK COUNT. Only an entry whose owner pair is a FROM is given anything, and a
#   mode is set only where the owner (after the map) is a TO: a file of root or of any other user, however it came into
#   the tree, is left as it is. The one exception is '*': it takes every owner, root's included, so it is refused
#   anywhere but /var/lib/stp-<name>, a tree just restored from a backup (deployment/BACKUP.md). The link count is a second line: it refuses a file of pos that has a name elsewhere
#   too (the bot's salt linked in), which the owner pair alone would pass. Not a race it closes: a pos process may still
#   give one of its own files a second name after it was checked here; that names a file pos owns already, and
#   protected_hardlinks keeps it from linking one it does not own.
# ⚠ DEPTH. At most MAX_DEPTH directories deep (one open descriptor each): a deeper directory is a STRAY, named and not
#   walked, never a crash half way.
#
# Output, one line each: STRAY <path> (<why>) | LEFT <path> (<user:group>) | changes are not printed. Exit 0 when it ran
# to the end (strays and LEFT included: the caller decides), 2 on a usage error or a TOP that cannot be trusted.
import grp
import os
import pwd
import re
import stat
import sys

O_DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
O_FILE = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY | os.O_CLOEXEC
MAX_DEPTH = 64


# Lines to stdout. A reader gone (SIGPIPE is ignored under web-user.sh) is no reason to stop half way, nor to lose a
# STRAY or LEFT line the operator is told to read (deployment/BACKUP.md): from the first failed write on, the lines go
# to stderr. A line that cannot go there either is dropped, the walk still finishes, and the exit is 1 (DROPPED).
STDOUT_GONE = False
DROPPED = False


def out(line):
    global STDOUT_GONE, DROPPED
    if not STDOUT_GONE:
        try:
            sys.stdout.write(line + '\n')
            sys.stdout.flush()
            return
        except OSError:
            STDOUT_GONE = True
            # What is still buffered for the dead reader goes nowhere, so the exit flush cannot fail (nor below, stderr's).
            null = os.open(os.devnull, os.O_WRONLY)
            os.dup2(null, 1)
            os.close(null)
    try:
        sys.stderr.write(line + '\n')
        sys.stderr.flush()
    except OSError:
        DROPPED = True
        null = os.open(os.devnull, os.O_WRONLY)
        os.dup2(null, 2)
        os.close(null)


# '*' takes every owner, root's included: only for a directory of the units' own, /var/lib/stp-<name> (STP_LIB in place
# of /var/lib for a test, with STP_WEB_USER_WALK_TEST=1), so a typo cannot hand /var/lib or / to a user.
STAR_NAME = re.compile(r'stp-[a-z0-9][a-z0-9._-]*')


def star_allowed(parent, base):
    # STP_LIB only for a test (STP_WEB_USER_WALK_TEST=1): on a host, /var/lib whatever the environment says.
    lib = os.environ.get('STP_LIB') if os.environ.get('STP_WEB_USER_WALK_TEST') == '1' else None
    return parent == os.path.abspath(lib or '/var/lib') and STAR_NAME.fullmatch(base) is not None


def die(msg):
    print('web-user-walk: ' + msg, file=sys.stderr)
    sys.exit(2)


def uid_of(s):
    return int(s) if s.isdigit() else pwd.getpwnam(s).pw_uid


def gid_of(s):
    return int(s) if s.isdigit() else grp.getgrnam(s).gr_gid


def pair_of(s):
    u, sep, g = s.partition(':')
    if not sep or not u or not g:
        die('not user:group: ' + s)
    try:
        return (uid_of(u), gid_of(g))
    except KeyError:
        die('no such user or group: ' + s)


def name_of(p):
    try:
        u = pwd.getpwuid(p[0]).pw_name
    except KeyError:
        u = str(p[0])
    try:
        g = grp.getgrgid(p[1]).gr_name
    except KeyError:
        g = str(p[1])
    return u + ':' + g


def main(argv):
    if not argv or argv[0].startswith('-'):
        die('usage: web-user-walk.py TOP [--map FROM=TO]... [--top-mode OCTAL] [--file-mode OCTAL] | TOP --list')
    top = argv[0]
    maps, top_mode, dir_mode, file_mode, listing, anyone = {}, None, None, None, False, None
    i = 1
    while i < len(argv):
        a = argv[i]
        if a == '--list':
            listing = True
            i += 1
            continue
        if i + 1 >= len(argv):
            die('missing value for ' + a)
        v = argv[i + 1]
        if a == '--map':
            f, sep, t = v.partition('=')
            if not sep:
                die('not FROM=TO: ' + v)
            if f == '*':
                anyone = pair_of(t)
            else:
                maps[pair_of(f)] = pair_of(t)
        elif a == '--top-mode':
            top_mode = int(v, 8)
        elif a == '--dir-mode':
            dir_mode = int(v, 8)
        elif a == '--file-mode':
            file_mode = int(v, 8)
        else:
            die('unknown option ' + a)
        i += 2
    if listing and (maps or anyone or top_mode is not None or dir_mode is not None or file_mode is not None):
        die('--list changes nothing: no --map or mode with it')
    if anyone is not None and maps:
        die("'*' maps every owner: no other --map with it")
    targets = set(maps.values()) | ({anyone} if anyone is not None else set())

    top = os.path.abspath(top)
    parent, base = os.path.split(top)
    if not base:
        die('TOP is /')
    if anyone is not None and not star_allowed(parent, base):
        die("'*' is only for a directory /var/lib/stp-<name>, not %s" % top)
    try:
        pfd = os.open(parent, O_DIR)
    except OSError as e:
        die('cannot open %s: %s' % (parent, e.strerror))
    pst = os.fstat(pfd)
    # The parent's entry for TOP must be one only root can change, or TOP itself could be swapped for a link.
    if pst.st_uid != 0 or pst.st_mode & 0o022:
        die('%s is not root\'s alone (%s %o): its entry %s could be swapped; refused' % (parent, name_of((pst.st_uid, pst.st_gid)), stat.S_IMODE(pst.st_mode), base))
    try:
        lst = os.stat(base, dir_fd=pfd, follow_symlinks=False)
    except FileNotFoundError:
        return 0
    if not stat.S_ISDIR(lst.st_mode):
        out('STRAY %s (not a directory)' % top)
        return 0
    try:
        tfd = os.open(base, O_DIR, dir_fd=pfd)
    except OSError as e:
        out('STRAY %s (%s)' % (top, e.strerror))
        return 0
    os.close(pfd)
    tst = os.fstat(tfd)
    dev = tst.st_dev

    def act(fd, st, path, is_dir, is_top):
        pair = (st.st_uid, st.st_gid)
        new = anyone if anyone is not None else maps.get(pair)
        if listing:
            return
        if new is not None and new != pair:
            os.fchown(fd, new[0], new[1])
        now = new if new is not None else pair
        if now not in targets:
            out('LEFT %s (%s)' % (path, name_of(pair)))
            return
        if is_top and top_mode is not None:
            os.fchmod(fd, top_mode)
        elif is_dir and not is_top and dir_mode is not None:
            os.fchmod(fd, dir_mode)
        elif not is_dir and file_mode is not None:
            os.fchmod(fd, file_mode)

    def walk(dfd, path, depth):
        try:
            names = sorted(os.listdir(dfd))
        except OSError as e:
            out('STRAY %s (cannot be listed: %s)' % (path, e.strerror))
            return
        for name in names:
            p = path + '/' + name
            try:
                st = os.stat(name, dir_fd=dfd, follow_symlinks=False)
            except FileNotFoundError:
                continue
            except OSError as e:
                out('STRAY %s (%s)' % (p, e.strerror))
                continue
            if st.st_dev != dev:
                out('STRAY %s (another filesystem)' % p)
                continue
            if stat.S_ISDIR(st.st_mode):
                if depth >= MAX_DEPTH:
                    out('STRAY %s (deeper than %d levels: not walked)' % (p, MAX_DEPTH))
                    continue
                flags = O_DIR
            elif stat.S_ISREG(st.st_mode):
                if st.st_nlink != 1:
                    out('STRAY %s (a second name: %d links)' % (p, st.st_nlink))
                    continue
                flags = O_FILE
            else:
                out('STRAY %s (not a regular file or a directory)' % p)
                continue
            try:
                fd = os.open(name, flags, dir_fd=dfd)
            except FileNotFoundError:
                continue
            except OSError as e:
                out('STRAY %s (%s)' % (p, e.strerror))
                continue
            try:
                f = os.fstat(fd)
                same = (f.st_ino, f.st_dev) == (st.st_ino, st.st_dev)
                if not same:
                    out('STRAY %s (swapped while it was read)' % p)
                elif f.st_dev != dev:
                    out('STRAY %s (another filesystem)' % p)
                elif stat.S_ISDIR(f.st_mode):
                    act(fd, f, p, True, False)
                    walk(fd, p, depth + 1)
                elif stat.S_ISREG(f.st_mode) and f.st_nlink == 1:
                    act(fd, f, p, False, False)
                else:
                    out('STRAY %s (not a regular file with one name)' % p)
            finally:
                os.close(fd)

    act(tfd, tst, top, True, True)
    walk(tfd, top, 1)
    os.close(tfd)
    return 0


if __name__ == '__main__':
    rc = main(sys.argv[1:])
    sys.exit(1 if DROPPED and not rc else rc)
