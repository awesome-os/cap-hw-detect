# awesome-os/cap-hw-detect

Zero-dependency Awesome-OS Hardware Detection, CPU Microarchitecture Tiering, and Adaptive Power/Scheduler Policy Capability (`io.github.awesome-os.cap-hw-detect`).

Adapts `chwd`, `intel-lpmd`, and `ananicy-rules` into declarative Awesome-OS capability profiles:

- **NVIDIA (`10de`)** -> `cap.gpu.nvidia-open` + CUDA compute profile
- **AMD (`1002`)** -> `cap.gpu.amdgpu` + ROCm / RADV Vulkan profile
- **Intel (`8086`)** -> `cap.gpu.intel-xe` + `intel-lpmd` low-power daemon policy
- **VirtIO (`1af4`)** -> `cap.vm.virtio-gpu` + cloud VM guest profile
- **Embedded ARM64 / RISC-V** -> `cap.embedded.sbc` profile
- **CPU Microarch Tiers** -> `znver4`, `x86_64_v4`, `x86_64_v3`, `x86_64`, `aarch64`, `riscv64`

## Commands

```bash
npm run build:prebuilt
npm test
```

## License

Apache-2.0 (2027 AwesomeOs contributors)
