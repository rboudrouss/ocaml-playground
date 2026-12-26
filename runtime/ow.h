#include <sys/types.h>

int ow_spawn(const char *path, int usepath, char *const argv[], char *const envp[], const char *cwd,
             const int fds[3]);
pid_t ow_waitpid(pid_t pid, int *wstatus, int options);
int ow_signalled(void);
void ow_poll(void);
