"""Pass the loopback socket registered with macOS to Slide Craft."""
import ctypes
import os
import sys


def main():
    node, server = sys.argv[1:]
    launch = ctypes.CDLL(None).launch_activate_socket
    launch.argtypes = [ctypes.c_char_p, ctypes.POINTER(ctypes.POINTER(ctypes.c_int)), ctypes.POINTER(ctypes.c_size_t)]
    launch.restype = ctypes.c_int
    fds = ctypes.POINTER(ctypes.c_int)()
    count = ctypes.c_size_t()
    result = launch(b"Listeners", ctypes.byref(fds), ctypes.byref(count))
    if result or count.value != 1:
        sys.exit(f"Slide Craft could not acquire its local socket ({result}).")
    fd = fds[0]
    os.set_inheritable(fd, True)
    env = {**os.environ, "SLIDE_CRAFT_SOCKET_FD": str(fd)}
    os.execve(node, [node, server], env)


if __name__ == "__main__":
    main()
