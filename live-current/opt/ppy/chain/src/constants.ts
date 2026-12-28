/**
 * X Layer Post-Quantum EVM L2 parameters (local PQ devnet).
 * Chain ID 1888 (0x760), native gas token OKB, NIST FIPS 204 ML-DSA-65.
 */
export const XLAYER_CHAIN_ID = 1888
export const PPY_CHAIN_ID = XLAYER_CHAIN_ID
export const BSC_CHAIN_ID = 97
export const BASE_FEE = 1_000_000_000n
export const DEFAULT_TIP = 1_000_000_000n
export const DEFAULT_MAX_FEE = BASE_FEE + DEFAULT_TIP
export const BLOCK_GAS_LIMIT = 30_000_000n
export const PREFUND = 1_000_000n * 10n ** 18n
export const TX_TYPE_MLDSA = 0xbb
export const SIGNING_PREFIX = 0x02

/** ML-DSA-65 descriptor: type byte 1, two reserved zero bytes. */
export const DESCRIPTOR = Uint8Array.of(0x01, 0x00, 0x00)
/** FIPS 204 domain context bound into every X Layer PQ account signature ("XLAYER"). */
export const SIGNING_CONTEXT = Uint8Array.of(0x58, 0x4c, 0x41, 0x59, 0x45, 0x52)

export const MLDSA65_PK_LEN = 1952
export const MLDSA65_SIG_LEN = 3309

export const ZERO_HASH = "0x" + "00".repeat(32)
export const ZERO_ADDRESS = "0x" + "00".repeat(20)
