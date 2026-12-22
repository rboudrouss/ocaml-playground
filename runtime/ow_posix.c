#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <spawn.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/select.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

#include <stdio.h>

#include <emscripten.h>
#include <wasi/api.h>

#include "ow.h"

extern char **environ;

/* kernel calls (library_ow.js) */
extern int ow_js_spawn(const char *blob, size_t len, int fd0, int fd1, int fd2);
extern int ow_js_wait_child(int pid);
extern int ow_js_reap(int pid, int *status);
extern int ow_js_would_block(int fd, int events);
extern int ow_js_wait_fds(const int *fds, const short *events, int n, int timeout_ms);
extern int ow_js_pipe(int *fds, int flags);
extern int ow_js_getpid(void);
extern int ow_js_getppid(void);
extern int ow_js_kill(int pid, int sig);
extern void ow_js_sigaction(int sig, int handled);
extern int ow_js_take_signal(void);

/* the signal the kernel holds for the process, raised: its handler runs */
int ow_signalled(void)
{
  int sig = ow_js_take_signal();
  if (sig) raise(sig);
  return sig;
}

/* argv and envp travel as one buffer: path, cwd, argc, argv..., envc, envp... */
struct buf { char *p; size_t len, cap; };

static void put(struct buf *b, const char *s)
{
  size_t n = strlen(s) + 1;
  if (b->len + n > b->cap) {
    b->cap = (b->len + n) * 2 + 256;
    b->p = realloc(b->p, b->cap);
  }
  memcpy(b->p + b->len, s, n);
  b->len += n;
}

static void put_int(struct buf *b, long n)
{
  char tmp[32];
  snprintf(tmp, sizeof tmp, "%ld", n);
  put(b, tmp);
}

static void put_vec(struct buf *b, char *const v[])
{
  long n = 0;
  if (v != NULL) while (v[n] != NULL) n++;
  put_int(b, n);
  for (long i = 0; i < n; i++) put(b, v[i]);
}

/* -errno or a pid; the child runs until it waits for something */
int ow_spawn(const char *path, int usepath, char *const argv[], char *const envp[], const char *cwd,
             const int fds[3])
{
  struct buf b = { NULL, 0, 0 };
  char here[4096];
  int r;
  if (cwd == NULL || cwd[0] != '/') {
    size_t n;
    if (getcwd(here, sizeof here) == NULL) strcpy(here, "/");
    n = strlen(here);
    if (cwd != NULL && n + strlen(cwd) + 2 < sizeof here) {
      if (here[n - 1] != '/') here[n++] = '/';
      strcpy(here + n, cwd);
    }
    cwd = here;
  }
  put(&b, path);
  put_int(&b, usepath);
  put(&b, cwd);
  put_vec(&b, argv);
  put_vec(&b, envp != NULL ? envp : environ);
  r = ow_js_spawn(b.p, b.len, fds[0], fds[1], fds[2]);
  free(b.p);
  return r;
}

static int status_of(int code)
{
  /* code < 0: killed by signal -code */
  return code < 0 ? (-code & 0x7f) : ((code & 0xff) << 8);
}

pid_t ow_waitpid(pid_t pid, int *wstatus, int options)
{
  for (;;) {
    int code;
    int r = ow_js_reap(pid, &code);
    if (r < 0) { errno = -r; return -1; }
    if (r > 0) {
      if (wstatus != NULL) *wstatus = status_of(code);
      return r;
    }
    if (options & WNOHANG) return 0;
    ow_js_wait_child(pid);
    if (ow_signalled()) { errno = EINTR; return -1; }
  }
}

pid_t __wrap_waitpid(pid_t pid, int *wstatus, int options) { return ow_waitpid(pid, wstatus, options); }

pid_t __wrap_wait(int *wstatus) { return ow_waitpid(-1, wstatus, 0); }

pid_t __wrap_wait4(pid_t pid, int *wstatus, int options, struct rusage *ru)
{
  if (ru != NULL) memset(ru, 0, sizeof *ru);
  return ow_waitpid(pid, wstatus, options);
}

pid_t __wrap_getpid(void) { return ow_js_getpid(); }
pid_t __wrap_getppid(void) { return ow_js_getppid(); }

int __wrap_kill(pid_t pid, int sig)
{
  int r = ow_js_kill(pid, sig);
  if (r < 0) { errno = -r; return -1; }
  return 0;
}

static int block_until(int fd, int events)
{
  if (ow_js_would_block(fd, events) && (fcntl(fd, F_GETFL) & O_NONBLOCK)) {
    errno = EAGAIN;
    return -1;
  }
  while (ow_js_would_block(fd, events)) {
    short ev = (short)events;
    ow_js_wait_fds(&fd, &ev, 1, -1);
    if (ow_signalled()) { errno = EINTR; return -1; }
  }
  return 0;
}

extern __wasi_errno_t __real___wasi_fd_read(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t n, __wasi_size_t *nread);
__wasi_errno_t __wrap___wasi_fd_read(__wasi_fd_t fd, const __wasi_iovec_t *iovs, size_t n, __wasi_size_t *nread)
{
  if (block_until(fd, POLLIN) < 0) return errno;
  return __real___wasi_fd_read(fd, iovs, n, nread);
}

extern int __real_poll(struct pollfd *fds, nfds_t n, int timeout);
int __wrap_poll(struct pollfd *fds, nfds_t n, int timeout)
{
  for (;;) {
    int r = __real_poll(fds, n, 0);
    if (r != 0 || timeout == 0) return r;
    {
      int *fv = malloc(sizeof(int) * (n + 1));
      short *ev = malloc(sizeof(short) * (n + 1));
      for (nfds_t i = 0; i < n; i++) { fv[i] = fds[i].fd; ev[i] = fds[i].events; }
      r = ow_js_wait_fds(fv, ev, (int)n, timeout);
      free(fv);
      free(ev);
      if (ow_signalled()) { errno = EINTR; return -1; }
      if (r == 0) return 0;
    }
  }
}

extern int __real_select(int n, fd_set *r, fd_set *w, fd_set *e, struct timeval *tv);
int __wrap_select(int n, fd_set *rs, fd_set *ws, fd_set *es, struct timeval *tv)
{
  fd_set r0, w0, e0;
  int timeout = tv == NULL ? -1 : (int)(tv->tv_sec * 1000 + tv->tv_usec / 1000);
  if (rs) r0 = *rs; else FD_ZERO(&r0);
  if (ws) w0 = *ws; else FD_ZERO(&w0);
  if (es) e0 = *es; else FD_ZERO(&e0);
  for (;;) {
    struct timeval zero = { 0, 0 };
    int r;
    if (rs) *rs = r0;
    if (ws) *ws = w0;
    if (es) *es = e0;
    r = __real_select(n, rs, ws, es, &zero);
    if (r != 0 || timeout == 0) return r;
    {
      int fv[FD_SETSIZE];
      short ev[FD_SETSIZE];
      int k = 0;
      for (int fd = 0; fd < n && fd < FD_SETSIZE; fd++) {
        short e = 0;
        if (rs && FD_ISSET(fd, &r0)) e |= POLLIN;
        if (ws && FD_ISSET(fd, &w0)) e |= POLLOUT;
        if (e) { fv[k] = fd; ev[k] = e; k++; }
      }
      r = ow_js_wait_fds(fv, ev, k, timeout);
      if (ow_signalled()) { errno = EINTR; return -1; }
      if (r == 0) {
        if (rs) FD_ZERO(rs);
        if (ws) FD_ZERO(ws);
        if (es) FD_ZERO(es);
        return 0;
      }
    }
  }
}

int __wrap_pipe(int fds[2])
{
  int r = ow_js_pipe(fds, 0);
  if (r < 0) { errno = -r; return -1; }
  return 0;
}

int __wrap_pipe2(int fds[2], int flags)
{
  int r = ow_js_pipe(fds, flags);
  if (r < 0) { errno = -r; return -1; }
  return 0;
}

int __wrap_system(const char *cmd)
{
  char *argv[] = { "sh", "-c", (char *)cmd, NULL };
  int fds[3] = { 0, 1, 2 };
  int pid, st;
  if (cmd == NULL) return 1;
  pid = ow_spawn("/bin/sh", 0, argv, NULL, NULL, fds);
  if (pid < 0) return 127 << 8;
  if (ow_waitpid(pid, &st, 0) < 0) return -1;
  return st;
}

/* posix_spawn: dup2 file actions on 0-2 only (musl's layout of the list) */
struct fdop {
  struct fdop *next, *prev;
  int cmd, fd, srcfd, oflag;
  mode_t mode;
  char path[];
};
#define FDOP_CLOSE 1
#define FDOP_DUP2 2
#define FDOP_OPEN 3
#define FDOP_CHDIR 4

static int do_posix_spawn(pid_t *pid, const char *path, int usepath, const posix_spawn_file_actions_t *fa,
                          char *const argv[], char *const envp[])
{
  int fds[3] = { 0, 1, 2 };
  const char *cwd = NULL;
  int r;
  if (fa != NULL && fa->__actions != NULL) {
    struct fdop *op = fa->__actions;
    while (op->next != NULL) op = op->next;
    for (; op != NULL; op = op->prev) {
      if (op->cmd == FDOP_DUP2 && op->fd >= 0 && op->fd <= 2)
        fds[op->fd] = op->srcfd >= 0 && op->srcfd <= 2 ? fds[op->srcfd] : op->srcfd;
      else if (op->cmd == FDOP_CHDIR) cwd = op->path;
    }
  }
  r = ow_spawn(path, usepath, argv, envp, cwd, fds);
  if (r < 0) return -r;
  if (pid != NULL) *pid = r;
  return 0;
}

int __wrap_posix_spawn(pid_t *pid, const char *path, const posix_spawn_file_actions_t *fa,
                       const posix_spawnattr_t *attr, char *const argv[], char *const envp[])
{
  (void)attr;
  return do_posix_spawn(pid, path, 0, fa, argv, envp);
}

int __wrap_posix_spawnp(pid_t *pid, const char *file, const posix_spawn_file_actions_t *fa,
                        const posix_spawnattr_t *attr, char *const argv[], char *const envp[])
{
  (void)attr;
  return do_posix_spawn(pid, file, 1, fa, argv, envp);
}

/* exec: run the program as a child, then exit with its status */
static int exec_as_child(const char *path, int usepath, char *const argv[], char *const envp[])
{
  int fds[3] = { 0, 1, 2 };
  int pid = ow_spawn(path, usepath, argv, envp, NULL, fds), st;
  if (pid < 0) { errno = -pid; return -1; }
  ow_waitpid(pid, &st, 0);
  _exit(WIFEXITED(st) ? WEXITSTATUS(st) : 128 + WTERMSIG(st));
}

int __wrap_execv(const char *path, char *const argv[]) { return exec_as_child(path, 0, argv, NULL); }
int __wrap_execve(const char *path, char *const argv[], char *const envp[]) { return exec_as_child(path, 0, argv, envp); }
int __wrap_execvp(const char *path, char *const argv[]) { return exec_as_child(path, 1, argv, NULL); }
int __wrap_execvpe(const char *path, char *const argv[], char *const envp[]) { return exec_as_child(path, 1, argv, envp); }

ssize_t splice(int in, off_t *in_off, int out, off_t *out_off, size_t len, unsigned flags)
{
  errno = EINVAL;
  return -1;
}

extern int __real_sigaction(int sig, const struct sigaction *restrict sa, struct sigaction *restrict old);
int __wrap_sigaction(int sig, const struct sigaction *restrict sa, struct sigaction *restrict old)
{
  int r = __real_sigaction(sig, sa, old);
  if (r == 0 && sa != NULL) ow_js_sigaction(sig, sa->sa_handler != SIG_DFL);
  return r;
}

extern void (*__real_signal(int sig, void (*handler)(int)))(int);
void (*__wrap_signal(int sig, void (*handler)(int)))(int)
{
  void (*r)(int) = __real_signal(sig, handler);
  if (r != SIG_ERR) ow_js_sigaction(sig, handler != SIG_DFL);
  return r;
}

int sigsuspend(const sigset_t *mask)
{
  errno = EINTR;
  return -1;
}

extern int __real_fcntl(int fd, int cmd, ...);
int __wrap_fcntl(int fd, int cmd, ...)
{
  va_list ap;
  int r;
  va_start(ap, cmd);
  switch (cmd) {
  case F_DUPFD_CLOEXEC: r = __real_fcntl(fd, F_DUPFD, va_arg(ap, int)); break;
  case F_GETLK: case F_SETLK: case F_SETLKW: r = __real_fcntl(fd, cmd, va_arg(ap, void *)); break;
  default: r = __real_fcntl(fd, cmd, va_arg(ap, int)); break;
  }
  va_end(ap);
  return r;
}

