/**
 * @file src/capability.mts
 * @description Awesome-OS Capability entrypoint (`io.github.awesome-os.cap-hw-detect`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectCpuTier,
  matchHardwareProfiles,
  probeHostHardware,
  recommendCapabilities,
  selectPowerPolicy,
  type CpuFeatureInput,
  type HardwareInventory,
} from './index.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const capabilityManifest = JSON.parse(
  readFileSync(join(root, 'manifest.json'), 'utf8'),
) as Record<string, unknown>;

export { detectCpuTier, matchHardwareProfiles, selectPowerPolicy };

export function createHwDetectCapability() {
  return {
    'hw.probe': () => probeHostHardware(),
    'hw.matchProfiles': (inventory: HardwareInventory) => matchHardwareProfiles(inventory),
    'hw.powerPolicy': (inventory: HardwareInventory) => selectPowerPolicy(inventory),
    'hw.recommendedCapabilities': (inventory: HardwareInventory) =>
      recommendCapabilities(inventory),
    'hw.cpuTier': (input: readonly string[] | CpuFeatureInput) => detectCpuTier(input),
  };
}
