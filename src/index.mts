/**
 * @file src/index.mts
 * @description Hardware detection, PCI/SBC capability profile matching,
 * CPU microarchitecture tiering, and adaptive power/scheduler policy selection
 * for Awesome-OS (`io.github.awesome-os.cap-hw-detect`).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { arch as osArch, cpus, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type CpuTierName =
  | 'znver4'
  | 'x86_64_v4'
  | 'x86_64_v3'
  | 'x86_64'
  | 'aarch64'
  | 'riscv64';

export type PowerPolicyId =
  | 'intel-lpmd'
  | 'performance-workstation'
  | 'cloud-vm-balanced'
  | 'embedded-powersave'
  | 'balanced-desktop';

export interface PciDevice {
  vendor: string;
  device?: string;
  classCode: string;
  slot?: string;
  name?: string;
}

export interface HardwareInventory {
  arch: string;
  cpuVendor?: string;
  cpuModel?: string;
  cpuFlags: string[];
  pciDevices: PciDevice[];
  virtualized?: boolean;
  embedded?: boolean;
  onBattery?: boolean;
  hybridCpu?: boolean;
}

export interface HardwareProfileMatchSpec {
  pciVendors?: string[];
  pciClasses?: string[];
  arches?: string[];
  virtualized?: boolean;
  embedded?: boolean;
}

export interface HardwareProfile {
  id: string;
  name: string;
  priority: number;
  match: HardwareProfileMatchSpec;
  capabilities: string[];
  kernelModules: string[];
  kernelParams: string[];
  powerPolicyHint: PowerPolicyId;
}

export interface MatchedHardwareProfile extends HardwareProfile {
  matchedDevices: PciDevice[];
  reason: string;
}

export interface CpuTierSpec {
  tier: CpuTierName;
  arch: string;
  optimizationTier: 'legacy' | 'performance' | 'embedded';
  optFlags: string;
  vendorHint?: string;
  requiredFlags: string[];
  capabilityTag: string;
}

export interface CpuFeatureInput {
  arch?: string;
  vendor?: string;
  flags: string[];
}

export interface CpuTierResult {
  tier: CpuTierName;
  arch: string;
  optimizationTier: 'legacy' | 'performance' | 'embedded';
  optFlags: string;
  capabilityTag: string;
  matchedFlags: string[];
}

export interface AnanicyRule {
  class: string;
  nice: number;
  ioclass: 'realtime' | 'best-effort' | 'idle';
}

export interface PowerPolicy {
  id: PowerPolicyId;
  governor: 'powersave' | 'performance' | 'schedutil';
  epp: 'power' | 'balance_power' | 'balance_performance' | 'performance';
  lpmdEnabled: boolean;
  hfiEnabled: boolean;
  schedulerProfile: string;
  ananicyRules: AnanicyRule[];
}

export interface PowerPolicySelection {
  policy: PowerPolicy;
  reason: string;
  capabilities: string[];
}

export interface ProfilesDatabase {
  schemaVersion: number;
  adaptedFrom: string[];
  hardwareProfiles: HardwareProfile[];
  cpuTiers: CpuTierSpec[];
  powerPolicies: Record<PowerPolicyId, PowerPolicy>;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const HW_PROFILES_DB = JSON.parse(
  readFileSync(join(root, 'profiles.json'), 'utf8'),
) as ProfilesDatabase;

function normalizeHex(code: string): string {
  return code.trim().toLowerCase().replace(/^0x/, '');
}

function normalizeArch(rawArch: string): string {
  const lowered = rawArch.trim().toLowerCase();
  if (lowered === 'x64' || lowered === 'amd64' || lowered === 'x86-64') return 'x86_64';
  if (lowered === 'arm64') return 'aarch64';
  return lowered;
}

function normalizeFlags(flags: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const raw of flags) {
    const f = raw.trim().toLowerCase();
    if (!f) continue;
    out.add(f);
    if (f === 'avx512vnni') out.add('avx512_vnni');
    if (f === 'avx512bf16') out.add('avx512_bf16');
    if (f === 'neon') out.add('asimd');
    if (f === 'rv64g' || f === 'rv64imafdc') out.add('rv64gc');
  }
  return out;
}

function findTierSpec(tier: CpuTierName): CpuTierSpec {
  const spec = HW_PROFILES_DB.cpuTiers.find((t) => t.tier === tier);
  if (!spec) {
    throw new Error(`Unknown CPU tier in profiles.json: ${tier}`);
  }
  return spec;
}

/**
 * Detects the highest supported Awesome-OS CPU microarchitecture tier from
 * ISA flags (and optional arch/vendor metadata).
 */
export function detectCpuTier(input: readonly string[] | CpuFeatureInput): CpuTierResult {
  const arch = Array.isArray(input) ? '' : normalizeArch(input.arch ?? '');
  const vendor = Array.isArray(input) ? '' : (input.vendor ?? '').trim();
  const rawFlags = Array.isArray(input) ? input : input.flags;
  const flagSet = normalizeFlags(rawFlags);

  const hasAll = (required: readonly string[]): boolean =>
    required.every((flag) => flagSet.has(flag));

  const buildResult = (tier: CpuTierName): CpuTierResult => {
    const spec = findTierSpec(tier);
    return {
      tier: spec.tier,
      arch: spec.arch,
      optimizationTier: spec.optimizationTier,
      optFlags: spec.optFlags,
      capabilityTag: spec.capabilityTag,
      matchedFlags: spec.requiredFlags.filter((f) => flagSet.has(f)),
    };
  };

  if (arch === 'aarch64' || flagSet.has('aarch64') || flagSet.has('arm64') || flagSet.has('asimd')) {
    return buildResult('aarch64');
  }

  if (arch === 'riscv64' || flagSet.has('riscv64') || flagSet.has('rv64gc')) {
    return buildResult('riscv64');
  }

  const znver4Spec = findTierSpec('znver4');
  const isIntel = vendor.toLowerCase().includes('intel');
  if (!isIntel && (flagSet.has('znver4') || hasAll(znver4Spec.requiredFlags))) {
    return buildResult('znver4');
  }

  const v4Spec = findTierSpec('x86_64_v4');
  if (hasAll(v4Spec.requiredFlags)) {
    return buildResult('x86_64_v4');
  }

  const v3Spec = findTierSpec('x86_64_v3');
  if (hasAll(v3Spec.requiredFlags)) {
    return buildResult('x86_64_v3');
  }

  return buildResult('x86_64');
}

/**
 * Matches a hardware inventory against Awesome-OS capability profiles
 * (PCI GPU/VM vendors, classes, and embedded ARM/RISC-V SBC indicators).
 */
export function matchHardwareProfiles(inventory: HardwareInventory): MatchedHardwareProfile[] {
  const arch = normalizeArch(inventory.arch);
  const matched: MatchedHardwareProfile[] = [];

  for (const profile of HW_PROFILES_DB.hardwareProfiles) {
    const spec = profile.match;
    const matchedDevices: PciDevice[] = [];
    let isMatch = false;
    let reason = '';

    if (spec.pciVendors && spec.pciVendors.length > 0) {
      const vendors = new Set(spec.pciVendors.map(normalizeHex));
      const classes = spec.pciClasses ? new Set(spec.pciClasses.map(normalizeHex)) : null;

      for (const dev of inventory.pciDevices) {
        const devVendor = normalizeHex(dev.vendor);
        const devClass = normalizeHex(dev.classCode).slice(0, 4);
        if (vendors.has(devVendor) && (!classes || classes.has(devClass))) {
          matchedDevices.push(dev);
        }
      }

      if (matchedDevices.length > 0) {
        isMatch = true;
        reason = `Matched PCI vendor ${matchedDevices.map((d) => normalizeHex(d.vendor)).join(',')}`;
      }
    }

    if (!isMatch && spec.virtualized && inventory.virtualized) {
      isMatch = true;
      reason = 'Matched virtualized guest environment';
    }

    if (!isMatch && spec.arches && spec.arches.includes(arch)) {
      const hasDiscreteGpu = inventory.pciDevices.some((d) => {
        const v = normalizeHex(d.vendor);
        return v === '10de' || v === '1002';
      });
      if (inventory.embedded || !hasDiscreteGpu) {
        isMatch = true;
        reason = `Matched embedded architecture ${arch}`;
      }
    }

    if (isMatch) {
      matched.push({
        ...profile,
        matchedDevices,
        reason,
      });
    }
  }

  return matched.sort((a, b) => b.priority - a.priority);
}

/**
 * Selects the optimal power & scheduler policy (adapting `intel-lpmd` and
 * `ananicy-rules`) for a given hardware inventory.
 */
export function selectPowerPolicy(inventory: HardwareInventory): PowerPolicySelection {
  const arch = normalizeArch(inventory.arch);
  const profiles = matchHardwareProfiles(inventory);

  const hasNvidia = profiles.some((p) => p.id === 'nvidia-open-cuda');
  const hasAmdGpu = profiles.some((p) => p.id === 'amd-amdgpu-rocm-vulkan');
  const hasIntelGpu = profiles.some((p) => p.id === 'intel-xe-lpmd');
  const hasVirtio = profiles.some((p) => p.id === 'virtio-cloud-vm');
  const isEmbedded =
    Boolean(inventory.embedded) ||
    profiles.some((p) => p.id === 'embedded-sbc') ||
    arch === 'aarch64' ||
    arch === 'riscv64';
  const isIntelCpu = (inventory.cpuVendor ?? '').toLowerCase().includes('intel');

  if (hasVirtio || inventory.virtualized) {
    return {
      policy: HW_PROFILES_DB.powerPolicies['cloud-vm-balanced'],
      reason: 'Virtualized guest detected; selecting paravirt throughput power policy.',
      capabilities: ['cap.power.schedutil', 'cap.scheduler.ananicy'],
    };
  }

  if (isEmbedded && !hasNvidia && !hasAmdGpu) {
    return {
      policy: HW_PROFILES_DB.powerPolicies['embedded-powersave'],
      reason: `Embedded ${arch} platform detected; selecting thermal-safe powersave policy.`,
      capabilities: ['cap.power.embedded-powersave', 'cap.scheduler.ananicy'],
    };
  }

  if ((hasIntelGpu || isIntelCpu) && (inventory.hybridCpu || inventory.onBattery || (!hasNvidia && !hasAmdGpu))) {
    return {
      policy: HW_PROFILES_DB.powerPolicies['intel-lpmd'],
      reason: 'Intel Xe / hybrid platform detected; enabling intel-lpmd low-power daemon policy.',
      capabilities: ['cap.power.intel-lpmd', 'cap.scheduler.ananicy'],
    };
  }

  if ((hasNvidia || hasAmdGpu) && !inventory.onBattery) {
    return {
      policy: HW_PROFILES_DB.powerPolicies['performance-workstation'],
      reason: 'Discrete NVIDIA/AMD GPU on AC power; selecting low-latency compute workstation policy.',
      capabilities: ['cap.power.performance', 'cap.scheduler.ananicy'],
    };
  }

  return {
    policy: HW_PROFILES_DB.powerPolicies['balanced-desktop'],
    reason: 'Defaulting to balanced interactive desktop power and scheduler policy.',
    capabilities: ['cap.power.schedutil', 'cap.scheduler.ananicy'],
  };
}

/**
 * Returns a deduplicated, ordered list of recommended Awesome-OS capability IDs
 * for a given hardware inventory (combining GPU/VM/SBC profiles, CPU tier, and
 * power/scheduler policy capabilities).
 */
export function recommendCapabilities(inventory: HardwareInventory): string[] {
  const caps = new Set<string>();
  const profiles = matchHardwareProfiles(inventory);
  for (const profile of profiles) {
    for (const c of profile.capabilities) caps.add(c);
  }
  const cpuTier = detectCpuTier({
    arch: inventory.arch,
    vendor: inventory.cpuVendor,
    flags: inventory.cpuFlags,
  });
  caps.add(cpuTier.capabilityTag);

  const power = selectPowerPolicy(inventory);
  for (const c of power.capabilities) caps.add(c);

  return [...caps];
}

/**
 * Probes the local host's hardware inventory using zero-dependency Node.js
 * runtime APIs and optional Linux `/proc/cpuinfo` & `/sys/bus/pci/devices`.
 */
export function probeHostHardware(): HardwareInventory {
  const arch = normalizeArch(osArch());
  const cpuList = cpus();
  const cpuModel = cpuList[0]?.model ?? '';
  let cpuVendor = '';
  let cpuFlags: string[] = [];
  const pciDevices: PciDevice[] = [];

  if (cpuModel.toLowerCase().includes('intel')) cpuVendor = 'GenuineIntel';
  else if (cpuModel.toLowerCase().includes('amd')) cpuVendor = 'AuthenticAMD';

  if (platform() === 'linux') {
    try {
      if (existsSync('/proc/cpuinfo')) {
        const cpuinfo = readFileSync('/proc/cpuinfo', 'utf8');
        const vendorMatch = cpuinfo.match(/^vendor_id\s*:\s*(.+)$/m);
        if (vendorMatch?.[1]) cpuVendor = vendorMatch[1].trim();
        const flagsMatch = cpuinfo.match(/^(?:flags|Features)\s*:\s*(.+)$/m);
        if (flagsMatch?.[1]) {
          cpuFlags = flagsMatch[1].trim().split(/\s+/).filter(Boolean);
        }
      }
    } catch {
      // Ignore permission or container procfs errors
    }

    try {
      const pciDir = '/sys/bus/pci/devices';
      if (existsSync(pciDir)) {
        for (const slot of readdirSync(pciDir)) {
          const vendorPath = join(pciDir, slot, 'vendor');
          const devicePath = join(pciDir, slot, 'device');
          const classPath = join(pciDir, slot, 'class');
          if (existsSync(vendorPath) && existsSync(classPath)) {
            const vendor = normalizeHex(readFileSync(vendorPath, 'utf8'));
            const device = existsSync(devicePath)
              ? normalizeHex(readFileSync(devicePath, 'utf8'))
              : undefined;
            const rawClass = normalizeHex(readFileSync(classPath, 'utf8'));
            pciDevices.push({
              slot,
              vendor,
              device,
              classCode: rawClass.slice(0, 4),
            });
          }
        }
      }
    } catch {
      // Ignore sysfs read errors in restricted sandboxes
    }
  }

  return {
    arch,
    cpuVendor: cpuVendor || undefined,
    cpuModel: cpuModel || undefined,
    cpuFlags,
    pciDevices,
    virtualized: cpuFlags.includes('hypervisor'),
    embedded: arch === 'aarch64' || arch === 'riscv64',
  };
}
