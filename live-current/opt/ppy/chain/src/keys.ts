import { ml_dsa65 } from "@noble/post-quantum/ml-dsa"
import { sha256 } from "@noble/hashes/sha2"
import { shake256 } from "@noble/hashes/sha3"
import { utf8ToBytes } from "@noble/hashes/utils"
import { ethers } from "ethers"
import { bytesToHex, concatBytes, hexToBytes } from "./bytes.ts"
import { encodeMldsaTx, mldsaSigningHash, prefixedRaw, type UnsignedTx } from "./codec.ts"
import { DESCRIPTOR, MLDSA65_PK_LEN, MLDSA65_SIG_LEN, SIGNING_CONTEXT } from "./constants.ts"

/**
 * X Layer Post-Quantum account cryptography: ML-DSA-65 (NIST FIPS 204).
 * - public key 1,952 bytes, signature 3,309 bytes
 * - address = SHAKE256(descriptor || pk)[:20]
 * - descriptor = [1, 0, 0]
 * - FIPS 204 context = "XLAYER"
 * - wallet seed is 48 bytes; the keygen seed is SHA-256(seed)
 *
 * Lattice math comes from @noble/post-quantum (ml_dsa65).
 */

const signMl = ml_dsa65.sign as (
  sk: Uint8Array,
  msg: Uint8Array,
  ctx?: Uint8Array,
) => Uint8Array

const verifyMl = ml_dsa65.verify as (
  pk: Uint8Array,
  msg: Uint8Array,
  sig: Uint8Array,
  ctx?: Uint8Array,
) => boolean

export function devSeed(name: string): Uint8Array {
  return shake256(utf8ToBytes(`xlayer-pq-devnet/v1/${name}`), { dkLen: 48 })
}

export function addressFromPublicKey(publicKey: Uint8Array): string {
  if (publicKey.length !== MLDSA65_PK_LEN) throw new Error("public key length")
  const digest = shake256(concatBytes(DESCRIPTOR, publicKey), { dkLen: 20 })
  return ethers.getAddress(bytesToHex(digest))
}

export function verifyMldsa(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  if (publicKey.length !== MLDSA65_PK_LEN || signature.length !== MLDSA65_SIG_LEN) return false
  return verifyMl(publicKey, message, signature, SIGNING_CONTEXT)
}

export class MldsaWallet {
  readonly seed: Uint8Array
  readonly publicKey: Uint8Array
  readonly secretKey: Uint8Array
  readonly address: string

  private constructor(seed: Uint8Array, publicKey: Uint8Array, secretKey: Uint8Array) {
    this.seed = seed
    this.publicKey = publicKey
    this.secretKey = secretKey
    this.address = addressFromPublicKey(publicKey)
  }

  static fromSeed(seed: Uint8Array): MldsaWallet {
    if (seed.length !== 48) throw new Error("wallet seed must be 48 bytes")
    const keySeed = sha256(seed)
    const keys = ml_dsa65.keygen(keySeed)
    return new MldsaWallet(seed, keys.publicKey, keys.secretKey)
  }

  static dev(name: string): MldsaWallet {
    return MldsaWallet.fromSeed(devSeed(name))
  }

  signTx(tx: UnsignedTx): string {
    const hash = mldsaSigningHash(tx)
    const signature = signMl(this.secretKey, hash, SIGNING_CONTEXT)
    const raw = encodeMldsaTx({ ...tx, publicKey: this.publicKey, signature })
    return prefixedRaw(raw)
  }
}

// BSC 开发网账户私钥不写在代码里，从环境变量读取（仅用于本地开发网）。
const BSC_DEV_KEY_ENV: Record<string, string> = {
  deployer: "PPY_BSC_DEV_DEPLOYER_KEY",
  alice: "PPY_BSC_DEV_ALICE_KEY",
  relayer: "PPY_BSC_DEV_RELAYER_KEY",
}

function readEnvKey(envName: string): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  const value = (env?.[envName] ?? "").trim()
  if (!value) return ""
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error(`${envName} 格式不对，应为 0x 开头的 64 位十六进制私钥`)
  return value
}

export const BSC_DEV_KEYS: Record<string, string> = Object.fromEntries(
  Object.entries(BSC_DEV_KEY_ENV).map(([name, envName]) => [name, readEnvKey(envName)]),
)

export function secpAddress(privateKey: string): string {
  return ethers.getAddress(ethers.computeAddress(privateKey))
}

export async function signSecpTx(privateKey: string, tx: UnsignedTx): Promise<string> {
  const wallet = new ethers.Wallet(privateKey)
  return wallet.signTransaction({
    type: 2,
    chainId: tx.chainId,
    nonce: Number(tx.nonce),
    maxFeePerGas: tx.maxFeePerGas,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
    gasLimit: tx.gasLimit,
    to: tx.to ?? undefined,
    value: tx.value,
    data: bytesToHex(tx.data),
  })
}

export function parseSecpRaw(raw: string, expectedChainId: bigint): UnsignedTx & { from: string; hash: string; type: number } {
  let tx: ethers.Transaction
  try {
    tx = ethers.Transaction.from(raw)
  } catch (error) {
    throw new Error(`cannot decode transaction: ${error instanceof Error ? error.message.split(" (")[0] : String(error)}`)
  }
  const type = tx.type ?? 0
  // Legacy pre-EIP-155 transactions carry no chain id (chainId 0); accept them on this devnet.
  const unprotectedLegacy = type === 0 && tx.chainId === 0n
  if (tx.chainId !== expectedChainId && !unprotectedLegacy) {
    throw new Error(`chain id mismatch: transaction has ${tx.chainId}, this node is ${expectedChainId}`)
  }
  if (!tx.signature) throw new Error("unsigned secp256k1 transaction")
  let from: string | null = null
  try {
    from = tx.from
  } catch {
    from = null
  }
  if (!from) throw new Error("invalid secp256k1 signature")
  // Legacy (type 0) and EIP-2930 (type 1) only carry gasPrice; treat it as both max fee and tip.
  const maxFee = tx.maxFeePerGas ?? tx.gasPrice
  if (maxFee == null) throw new Error("missing fee")
  const tip = tx.maxPriorityFeePerGas ?? maxFee
  return {
    chainId: unprotectedLegacy ? expectedChainId : tx.chainId,
    nonce: BigInt(tx.nonce),
    maxPriorityFeePerGas: tip,
    maxFeePerGas: maxFee,
    gasLimit: tx.gasLimit,
    to: tx.to,
    value: tx.value,
    data: hexToBytes(tx.data),
    from: ethers.getAddress(from),
    hash: tx.hash!,
    type,
  }
}
