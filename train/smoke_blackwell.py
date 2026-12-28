"""Run in the separate GPU environment. A Liger failure never changes the baseline."""
import argparse
import ctypes
import os
import subprocess
import sys


def free_ram():
    if os.name == "nt":
        class Memory(ctypes.Structure):
            _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32),
                        ("total", ctypes.c_uint64), ("available", ctypes.c_uint64),
                        ("rest", ctypes.c_uint64 * 5)]

        status = Memory()
        status.length = ctypes.sizeof(status)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise ctypes.WinError()
        return status.available
    return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")


def check():
    import torch
    print("torch", torch.__version__, "CUDA", torch.version.cuda, "free RAM MiB", free_ram() >> 20)
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable")
    device = torch.cuda.current_device()
    arch = "sm_%d%d" % torch.cuda.get_device_capability(device)
    supported = "sm_120" in torch.cuda.get_arch_list()
    print(torch.cuda.get_device_name(device), arch, "sm_120 compiled", supported,
          "free VRAM MiB", torch.cuda.mem_get_info(device)[0] >> 20)
    if arch != "sm_120" or not supported or not torch.cuda.is_bf16_supported():
        raise RuntimeError("Check Blackwell GPU and CUDA wheel for sm_120 and bf16")
    x = torch.randn(16, 128, device=device, dtype=torch.bfloat16, requires_grad=True)
    if not (x @ x.T).isfinite().all().item():
        raise RuntimeError("bf16 matmul failed")
    import bitsandbytes as bnb
    layer = bnb.nn.Linear4bit(128, 64, bias=False, compute_dtype=torch.bfloat16,
                             compress_statistics=True, quant_type="nf4").to(device)
    y = layer(x)
    y.float().square().mean().backward()
    if not y.isfinite().all() or x.grad is None or not x.grad.isfinite().all() or not x.grad.abs().sum():
        raise RuntimeError("NF4 forward/backward failed")
    print("BLACKWELL_OK bf16 + bitsandbytes", bnb.__version__, "NF4 forward/backward")


def liger():
    from liger_kernel.transformers import LigerRMSNorm
    import torch
    x = torch.randn(2, 128, 512, device="cuda", dtype=torch.bfloat16, requires_grad=True)
    norm = LigerRMSNorm(512).to(device="cuda", dtype=torch.bfloat16)
    norm(x).float().square().mean().backward()
    if x.grad is None or not x.grad.isfinite().all():
        raise RuntimeError("Liger gradient failed")
    print("LIGER_OK")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--probe-liger", action="store_true", help="Run only the optional isolated Liger test")
    parser.add_argument("--worker", choices=("base", "liger"), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        (liger if args.worker == "liger" else check)()
        return 0
    worker = "liger" if args.probe_liger else "base"
    try:
        result = subprocess.run([sys.executable, "-u", __file__, "--worker", worker],
                                timeout=300 if args.probe_liger else 10, check=False)
        if result.returncode == 0:
            return 0
    except subprocess.TimeoutExpired:
        print(worker, "timed out")
    if args.probe_liger:
        print("LIGER_FALLBACK_TO_SDPA")
        return 0
    print("BLACKWELL_CHECK_FAILED")
    return 1


if __name__ == "__main__":
    sys.exit(main())
