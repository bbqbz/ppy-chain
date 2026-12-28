/**
 * 首页合约地址与 OKX 购买入口。
 *
 * 拿到正式 CA 后只改这里：
 * 1. 把 TOKEN_CA 设成完整合约地址，例如 "0xabc..."。
 *    留空表示尚未公布：首页显示「合约地址：待公布」，点击不会复制任何地址。
 * 2. 把 OKX_BUY_URL 改成该代币的 OKX 购买页，例如：
 *    https://web3.okx.com/zh-hans/token/x-layer/<合约地址>
 *    现在没有 CA，所以指向 OKX DEX 通用入口。
 */
export const TOKEN_CA = "0xc37e7484BccE1aee35148290a0e68B36Da77f204"

export const OKX_BUY_URL = "https://web3.okx.com/zh-hans/token/x-layer/0xc37e7484BccE1aee35148290a0e68B36Da77f204"

export function publishedCa(): string {
  const ca = TOKEN_CA.trim()
  return /^0x[a-fA-F0-9]{40}$/.test(ca) ? ca : ""
}

/** 官方推特（X） */
export const OFFICIAL_X_URL = "https://x.com/ppydotpw"
