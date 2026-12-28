import assert from "node:assert/strict"
import { test } from "node:test"
import { RLP } from "@ethereumjs/rlp"
import { ethers } from "ethers"
import { bytesToHex, hexToBytes } from "../chain/src/bytes.ts"
import { Chain } from "../chain/src/chain.ts"
import { mldsaSigningHash } from "../chain/src/codec.ts"
import { MldsaWallet, verifyMldsa } from "../chain/src/keys.ts"
import { rlpEncode } from "../chain/src/rlp.ts"
import { startServer } from "../chain/src/server.ts"
import { XLAYER_CHAIN_ID } from "../chain/src/constants.ts"

test("rlp matches ethereumjs and ML-DSA addresses are stable", () => {
  const sample = [hexToBytes("0x01"), new Uint8Array(), [], hexToBytes("0x010000")]
  const ours = rlpEncode(sample)
  const theirs = RLP.encode(sample)
  assert.equal(bytesToHex(ours), bytesToHex(theirs))
  const alice = MldsaWallet.dev("alice")
  const again = MldsaWallet.dev("alice")
  assert.equal(alice.address, again.address)
  assert.equal(alice.publicKey.length, 1952)
  const message = new Uint8Array(32).fill(7)
  const sig = (alice as unknown as { secretKey: Uint8Array }).secretKey
  void sig
  const raw = alice.signTx({
    chainId: BigInt(XLAYER_CHAIN_ID),
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    gasLimit: 21000n,
    to: again.address,
    value: 1n,
    data: new Uint8Array(),
  })
  assert.equal(raw.slice(0, 4), "0xbb")
  const hash = mldsaSigningHash({
    chainId: BigInt(XLAYER_CHAIN_ID),
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    gasLimit: 21000n,
    to: again.address,
    value: 1n,
    data: new Uint8Array(),
  })
  assert.equal(hash.length, 32)
  const other = mldsaSigningHash({
    chainId: 1n,
    nonce: 0n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    gasLimit: 21000n,
    to: again.address,
    value: 1n,
    data: new Uint8Array(),
  })
  assert.notEqual(bytesToHex(hash), bytesToHex(other))
  assert.equal(verifyMldsa(new Uint8Array(32), new Uint8Array(3309), alice.publicKey), false)
})

test("devnet produces blocks and accepts an ML-DSA-65 transfer over JSON-RPC", async () => {
  const chain = await Chain.create({ mode: "mldsa", chainId: XLAYER_CHAIN_ID, blockMs: 0 })
  const server = await startServer(chain, { port: 0 })
  try {
    assert.equal(chain.latestBlock().number, 0)
    await chain.mine()
    assert.equal(chain.latestBlock().number, 1)
    const provider = new ethers.JsonRpcProvider(server.url)
    const network = await provider.getNetwork()
    assert.equal(Number(network.chainId), XLAYER_CHAIN_ID)
    const alice = chain.devs.find((dev) => dev.name === "alice")!
    const bob = chain.devs.find((dev) => dev.name === "bob")!
    const before = await provider.getBalance(alice.address)
    assert.ok(before > 0n)
    const value = ethers.parseEther("1")
    const hash = await chain.rpc("eth_sendTransaction", [{
      from: alice.address,
      to: bob.address,
      value: ethers.toQuantity(value),
    }]) as string
    const receipt = await provider.getTransactionReceipt(hash)
    assert.ok(receipt)
    assert.equal(receipt.status, 1)
    assert.equal(receipt.from, alice.address)
    assert.equal(receipt.to, bob.address)
    const bobBalance = await provider.getBalance(bob.address)
    assert.equal(bobBalance, before + value)
    const tx = await provider.getTransaction(hash)
    assert.equal(tx?.hash, hash)
    const block = await provider.getBlock(receipt.blockNumber)
    assert.ok(block)
    assert.equal(block?.transactions.includes(hash), true)
    await assert.rejects(chain.applyRaw("0x7a" + "00".repeat(8)))
  } finally {
    await server.close()
  }
})

test("a long pause keeps transaction ages aligned with their blocks", async () => {
  const start = Math.floor(Date.now() / 1000) - 100 * 3600
  const chain = await Chain.create({ mode: "mldsa", chainId: XLAYER_CHAIN_ID, blockMs: 2000, genesisTime: start })
  try {
    const alice = chain.devs.find((dev) => dev.name === "alice")!
    const bob = chain.devs.find((dev) => dev.name === "bob")!
    chain.setClock(start + 3600)
    const hash = await chain.sendFrom(alice.address, { to: bob.address, value: 1n })
    const included = chain.txs.get(hash)!
    const span = chain.blocks[included.blockNumber].timestamp - chain.blocks[0].timestamp
    chain.setClock(null)
    await chain.mine()
    const now = Math.floor(Date.now() / 1000)
    assert.ok(Math.abs(chain.latestBlock().timestamp - now) <= 2)
    assert.equal(chain.blocks[included.blockNumber].timestamp - chain.blocks[0].timestamp, span)
    assert.equal(included.blockHash, chain.blocks[included.blockNumber].hash)
    assert.ok(now - chain.blocks[included.blockNumber].timestamp < 120)
  } finally {
    chain.stop()
  }
})

test("X Layer node rejects tampered ML-DSA-65 signature, accepts secp256k1 tx in compatibility mode, and serves verifiable xlayer_getPqProof", async () => {
  const chain = await Chain.create({ mode: "mldsa", chainId: XLAYER_CHAIN_ID, blockMs: 0 })
  try {
    const alice = MldsaWallet.dev("alice")
    const bob = MldsaWallet.dev("bob")

    // 1. Valid ML-DSA-65 signed raw tx succeeds & passes xlayer_getPqProof
    const validRaw = alice.signTx({
      chainId: BigInt(XLAYER_CHAIN_ID),
      nonce: 0n,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 2_000_000_000n,
      gasLimit: 21_000n,
      to: bob.address,
      value: ethers.parseEther("1"),
      data: new Uint8Array(),
    })
    const hash = await chain.applyRawNow(validRaw)
    const proof = await chain.rpc("xlayer_getPqProof", [hash]) as {
      isPostQuantum: boolean
      publicKey: string
      publicKeyBytes: number
      signature: string
      signatureBytes: number
      signingHash: string
      derivedAddress: string
      nodeVerified: boolean
    }
    assert.equal(proof.isPostQuantum, true)
    assert.equal(proof.publicKeyBytes, 1952)
    assert.equal(proof.signatureBytes, 3309)
    assert.equal(proof.nodeVerified, true)
    assert.equal(proof.derivedAddress.toLowerCase(), alice.address.toLowerCase())
    const pkBytes = hexToBytes(proof.publicKey)
    const sigBytes = hexToBytes(proof.signature)
    const msgBytes = hexToBytes(proof.signingHash)
    assert.equal(verifyMldsa(msgBytes, sigBytes, pkBytes), true)

    // 2. Flip 1 bit in signature -> independent verifyMldsa & node both REJECT
    const badSig = new Uint8Array(sigBytes)
    badSig[badSig.length - 1] ^= 0x01
    assert.equal(verifyMldsa(msgBytes, badSig, pkBytes), false)

    const validRawBytes = hexToBytes(validRaw)
    const tamperedBytes = new Uint8Array(validRawBytes)
    tamperedBytes[tamperedBytes.length - 1] ^= 0x01
    await assert.rejects(chain.applyRawNow(bytesToHex(tamperedBytes)), /invalid ML-DSA-65 signature/)

    // 3. Classical secp256k1 EIP-1559 tx -> X Layer PQ node REJECTS
    const secpWallet = ethers.Wallet.createRandom()
    const secpRaw = await secpWallet.signTransaction({
      type: 2,
      chainId: XLAYER_CHAIN_ID,
      nonce: 0,
      maxPriorityFeePerGas: 1_000_000_000n,
      maxFeePerGas: 2_000_000_000n,
      gasLimit: 21_000n,
      to: bob.address,
      value: 1n,
    })
    // Compatibility mode: an unfunded secp256k1 sender is parsed and rejected only for funds, not for signature type.
    await assert.rejects(chain.applyRawNow(secpRaw), /insufficient funds/)
  } finally {
    chain.stop()
  }
})

test("compatibility mode accepts legacy, EIP-2930 and EIP-1559 secp256k1 transfers alongside ML-DSA-65", async () => {
  const chain = await Chain.create({ mode: "mldsa", chainId: XLAYER_CHAIN_ID, blockMs: 0 })
  const server = await startServer(chain, { port: 0 })
  try {
    const alice = chain.devs.find((dev) => dev.name === "alice")!
    const wallet = ethers.Wallet.createRandom()
    const fund = await chain.rpc("eth_sendTransaction", [{
      from: alice.address,
      to: wallet.address,
      value: ethers.toQuantity(ethers.parseEther("1")),
    }]) as string
    assert.equal((await chain.rpc("eth_getTransactionReceipt", [fund]) as { status: string }).status, "0x1")
    const pqProof = await chain.rpc("xlayer_getPqProof", [fund]) as { isPostQuantum: boolean }
    assert.equal(pqProof.isPostQuantum, true)

    const receiver = ethers.Wallet.createRandom().address
    const fee = { gasLimit: 60_000n, gasPrice: 2_000_000_000n }
    const legacy = await wallet.signTransaction({ type: 0, chainId: XLAYER_CHAIN_ID, nonce: 0, ...fee, to: receiver, value: ethers.parseEther("0.001") })
    const access = await wallet.signTransaction({ type: 1, chainId: XLAYER_CHAIN_ID, nonce: 1, ...fee, to: receiver, value: ethers.parseEther("0.001") })
    const dynamic = await wallet.signTransaction({
      type: 2, chainId: XLAYER_CHAIN_ID, nonce: 2,
      maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n,
      gasLimit: 60_000n, to: receiver, value: ethers.parseEther("0.001"),
    })
    for (const [raw, type] of [[legacy, "0x0"], [access, "0x1"], [dynamic, "0x2"]] as const) {
      const hash = await chain.rpc("eth_sendRawTransaction", [raw]) as string
      assert.equal(hash, ethers.keccak256(raw))
      const receipt = await chain.rpc("eth_getTransactionReceipt", [hash]) as { status: string; from: string; type: string }
      assert.equal(receipt.status, "0x1")
      assert.equal(receipt.from.toLowerCase(), wallet.address.toLowerCase())
      assert.equal(receipt.type, type)
      const proof = await chain.rpc("xlayer_getPqProof", [hash]) as { isPostQuantum: boolean; algorithm: string }
      assert.equal(proof.isPostQuantum, false)
      assert.equal(proof.algorithm, "ECDSA")
      const block = await chain.rpc("eth_getBlockByNumber", ["pending", true]) as { transactions: Array<{ hash: string }> }
      assert.ok(block.transactions.some((tx) => tx.hash === hash))
    }
    assert.equal(await chain.balanceOf(receiver), ethers.parseEther("0.003"))
    assert.equal(await chain.rpc("eth_getTransactionCount", [wallet.address, "pending"]), "0x3")

    // Tampered secp256k1 signature is still rejected.
    const next = await wallet.signTransaction({ type: 2, chainId: XLAYER_CHAIN_ID, nonce: 3, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1n, gasLimit: 21_000n, to: receiver, value: 1n })
    const parsed = ethers.Transaction.from(next)
    parsed.signature = ethers.Signature.from({ r: parsed.signature!.r, s: parsed.signature!.s, yParity: (parsed.signature!.yParity ^ 1) as 0 | 1 })
    await assert.rejects(chain.rpc("eth_sendRawTransaction", [parsed.serialized]))

    // Wrong chain id is rejected with a clear reason.
    const wrongChain = await wallet.signTransaction({ type: 0, chainId: 1, nonce: 3, ...fee, to: receiver, value: 1n })
    await assert.rejects(chain.rpc("eth_sendRawTransaction", [wrongChain]), /chain id mismatch/)

    // Wallet fee / block RPC methods.
    assert.equal(await chain.rpc("eth_maxPriorityFeePerGas"), "0x3b9aca00")
    const history = await chain.rpc("eth_feeHistory", ["0x4", "latest", [25, 75]]) as { oldestBlock: string; baseFeePerGas: string[]; gasUsedRatio: number[]; reward: string[][] }
    assert.equal(history.baseFeePerGas.length, history.gasUsedRatio.length + 1)
    assert.equal(history.reward.length, history.gasUsedRatio.length)
    assert.equal(history.reward[0].length, 2)
    assert.ok(await chain.rpc("eth_getBlockByNumber", ["pending", false]))
    const estimate = await chain.rpc("eth_estimateGas", [{ from: wallet.address, to: receiver, value: "0x1", gasPrice: "0x77359400" }]) as string
    assert.ok(BigInt(estimate) >= 21_000n)
    const info = await chain.rpc("ppy_chain") as { signature: string; compatibilityMode: boolean }
    assert.equal(info.signature, "ML-DSA-65")
    assert.equal(info.compatibilityMode, true)
  } finally {
    await server.close()
    chain.stop()
  }
})
