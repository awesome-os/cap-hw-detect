import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  detectCpuTier,
  matchHardwareProfiles,
  probeHostHardware,
  recommendCapabilities,
  selectPowerPolicy,
  type HardwareInventory,
} from '../src/index.mts';
import {
  capabilityManifest,
  createHwDetectCapability,
} from '../src/capability.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('matchHardwareProfiles maps NVIDIA, AMD, Intel, VirtIO, and Embedded ARM/RISC-V to capabilities', () => {
  const nvidiaInv: HardwareInventory = {
    arch: 'x86_64',
    cpuVendor: 'AuthenticAMD',
    cpuFlags: ['avx2', 'fma'],
    pciDevices: [{ vendor: '10de', device: '2684', classCode: '0300' }],
  };
  const nvidiaProfiles = matchHardwareProfiles(nvidiaInv);
  assert.equal(nvidiaProfiles[0]?.id, 'nvidia-open-cuda');
  assert.ok(nvidiaProfiles[0]?.capabilities.includes('cap.gpu.nvidia-open'));
  assert.ok(nvidiaProfiles[0]?.capabilities.includes('cap.compute.cuda'));

  const amdInv: HardwareInventory = {
    arch: 'x86_64',
    cpuVendor: 'AuthenticAMD',
    cpuFlags: ['avx2'],
    pciDevices: [{ vendor: '0x1002', device: '744c', classCode: '0x0300' }],
  };
  const amdProfiles = matchHardwareProfiles(amdInv);
  assert.equal(amdProfiles[0]?.id, 'amd-amdgpu-rocm-vulkan');
  assert.ok(amdProfiles[0]?.capabilities.includes('cap.gpu.amdgpu'));
  assert.ok(amdProfiles[0]?.capabilities.includes('cap.compute.rocm'));
  assert.ok(amdProfiles[0]?.capabilities.includes('cap.gfx.vulkan-radv'));

  const intelInv: HardwareInventory = {
    arch: 'x86_64',
    cpuVendor: 'GenuineIntel',
    cpuFlags: ['avx2'],
    pciDevices: [{ vendor: '8086', device: '7d55', classCode: '0300' }],
  };
  const intelProfiles = matchHardwareProfiles(intelInv);
  assert.equal(intelProfiles[0]?.id, 'intel-xe-lpmd');
  assert.ok(intelProfiles[0]?.capabilities.includes('cap.gpu.intel-xe'));
  assert.ok(intelProfiles[0]?.capabilities.includes('cap.power.intel-lpmd'));

  const virtioInv: HardwareInventory = {
    arch: 'x86_64',
    cpuFlags: ['sse2', 'hypervisor'],
    pciDevices: [{ vendor: '1af4', device: '1050', classCode: '0300' }],
    virtualized: true,
  };
  const virtioProfiles = matchHardwareProfiles(virtioInv);
  assert.equal(virtioProfiles[0]?.id, 'virtio-cloud-vm');
  assert.ok(virtioProfiles[0]?.capabilities.includes('cap.vm.virtio-gpu'));
  assert.ok(virtioProfiles[0]?.capabilities.includes('cap.vm.cloud-guest'));

  const armSbcInv: HardwareInventory = {
    arch: 'aarch64',
    cpuFlags: ['asimd'],
    pciDevices: [],
    embedded: true,
  };
  const armProfiles = matchHardwareProfiles(armSbcInv);
  assert.equal(armProfiles[0]?.id, 'embedded-sbc');
  assert.ok(armProfiles[0]?.capabilities.includes('cap.embedded.sbc'));

  const riscvSbcInv: HardwareInventory = {
    arch: 'riscv64',
    cpuFlags: ['rv64gc'],
    pciDevices: [],
    embedded: true,
  };
  const riscvProfiles = matchHardwareProfiles(riscvSbcInv);
  assert.equal(riscvProfiles[0]?.id, 'embedded-sbc');
  assert.ok(riscvProfiles[0]?.capabilities.includes('cap.embedded.sbc'));
});

test('detectCpuTier resolves znver4, x86_64_v4, x86_64_v3, x86_64, aarch64, and riscv64', () => {
  const znver4 = detectCpuTier([
    'avx',
    'avx2',
    'bmi1',
    'bmi2',
    'fma',
    'f16c',
    'movbe',
    'xsave',
    'avx512f',
    'avx512bw',
    'avx512cd',
    'avx512dq',
    'avx512vl',
    'avx512_vnni',
    'avx512_bf16',
  ]);
  assert.equal(znver4.tier, 'znver4');
  assert.equal(znver4.optimizationTier, 'performance');
  assert.equal(znver4.capabilityTag, 'cap.cpu.znver4');

  const v4 = detectCpuTier([
    'avx2',
    'avx512f',
    'avx512bw',
    'avx512cd',
    'avx512dq',
    'avx512vl',
  ]);
  assert.equal(v4.tier, 'x86_64_v4');
  assert.equal(v4.capabilityTag, 'cap.cpu.x86_64_v4');

  const intelV4 = detectCpuTier({
    vendor: 'GenuineIntel',
    flags: [
      'avx2',
      'avx512f',
      'avx512bw',
      'avx512cd',
      'avx512dq',
      'avx512vl',
      'avx512_vnni',
      'avx512_bf16',
    ],
  });
  assert.equal(intelV4.tier, 'x86_64_v4');

  const v3 = detectCpuTier(['avx', 'avx2', 'bmi1', 'bmi2', 'fma', 'f16c', 'movbe', 'xsave']);
  assert.equal(v3.tier, 'x86_64_v3');
  assert.equal(v3.capabilityTag, 'cap.cpu.x86_64_v3');

  const legacy = detectCpuTier(['sse2', 'sse4_1']);
  assert.equal(legacy.tier, 'x86_64');
  assert.equal(legacy.optimizationTier, 'legacy');

  const aarch64 = detectCpuTier(['fp', 'asimd', 'evtstrm']);
  assert.equal(aarch64.tier, 'aarch64');
  assert.equal(aarch64.optimizationTier, 'embedded');

  const riscv64 = detectCpuTier(['rv64gc']);
  assert.equal(riscv64.tier, 'riscv64');
  assert.equal(riscv64.optimizationTier, 'embedded');
});

test('selectPowerPolicy chooses intel-lpmd, workstation, cloud-vm, embedded, and balanced policies', () => {
  const intelPolicy = selectPowerPolicy({
    arch: 'x86_64',
    cpuVendor: 'GenuineIntel',
    cpuFlags: ['avx2'],
    pciDevices: [{ vendor: '8086', classCode: '0300' }],
    hybridCpu: true,
  });
  assert.equal(intelPolicy.policy.id, 'intel-lpmd');
  assert.equal(intelPolicy.policy.lpmdEnabled, true);
  assert.ok(intelPolicy.capabilities.includes('cap.power.intel-lpmd'));

  const workstationPolicy = selectPowerPolicy({
    arch: 'x86_64',
    cpuVendor: 'AuthenticAMD',
    cpuFlags: ['avx2'],
    pciDevices: [{ vendor: '10de', classCode: '0300' }],
    onBattery: false,
  });
  assert.equal(workstationPolicy.policy.id, 'performance-workstation');
  assert.equal(workstationPolicy.policy.governor, 'performance');

  const vmPolicy = selectPowerPolicy({
    arch: 'x86_64',
    cpuFlags: ['hypervisor'],
    pciDevices: [{ vendor: '1af4', classCode: '0300' }],
    virtualized: true,
  });
  assert.equal(vmPolicy.policy.id, 'cloud-vm-balanced');

  const embeddedPolicy = selectPowerPolicy({
    arch: 'aarch64',
    cpuFlags: ['asimd'],
    pciDevices: [],
    embedded: true,
  });
  assert.equal(embeddedPolicy.policy.id, 'embedded-powersave');
  assert.equal(embeddedPolicy.policy.epp, 'power');

  const balancedPolicy = selectPowerPolicy({
    arch: 'x86_64',
    cpuVendor: 'AuthenticAMD',
    cpuFlags: ['avx2'],
    pciDevices: [],
  });
  assert.equal(balancedPolicy.policy.id, 'balanced-desktop');
});

test('Capability manifest, runtime entrypoint, and prebuilt/manifest conform to SemVer-Triplet Algebra', () => {
  assert.equal(capabilityManifest.id, 'io.github.awesome-os.cap-hw-detect');
  assert.equal(capabilityManifest.license, 'Apache-2.0');
  assert.equal(capabilityManifest.isolation, 'section');
  assert.match(
    String(capabilityManifest.version),
    /^0\.0\.0-t[a-f0-9]{8}\.[a-f0-9]{8}\.[a-f0-9]{8}\.0$/,
  );

  const cap = createHwDetectCapability();
  const host = cap['hw.probe']();
  assert.ok(typeof host.arch === 'string' && host.arch.length > 0);
  assert.deepEqual(host.arch, probeHostHardware().arch);

  const sampleInv: HardwareInventory = {
    arch: 'x86_64',
    cpuVendor: 'AuthenticAMD',
    cpuFlags: [
      'avx',
      'avx2',
      'bmi1',
      'bmi2',
      'fma',
      'f16c',
      'movbe',
      'xsave',
    ],
    pciDevices: [{ vendor: '1002', classCode: '0300' }],
  };
  const recs = cap['hw.recommendedCapabilities'](sampleInv);
  assert.deepEqual(recs, recommendCapabilities(sampleInv));
  assert.ok(recs.includes('cap.gpu.amdgpu'));
  assert.ok(recs.includes('cap.cpu.x86_64_v3'));
  assert.ok(recs.includes('cap.scheduler.ananicy'));

  const prebuiltText = readFileSync(join(root, 'prebuilt', 'manifest'), 'utf8');
  assert.match(prebuiltText, /^abi=[a-f0-9]{8}$/m);
  assert.match(prebuiltText, /^signature=[a-f0-9]{8}$/m);
  assert.match(prebuiltText, /^impl=[a-f0-9]{8}$/m);
});
