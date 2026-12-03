// 图片路径相对站点根目录，适用于正式站和本地预览。
export const paymentConfig = {
  contactEmail: 'pengjasper@icloud.com',
  cnyPerUsd: 7.25,
  donationsEnabled: false,
  wechatEnabled: false,
  alipayEnabled: false,
  wechatQr: 'assets/pay/wechat-reward.png',
  alipayQr: 'assets/pay/alipay.png',
  usdtNetworks: {
    trc20: { label: 'TRON（TRC20）', address: 'TCTsY1ZZZzTAg6R7t2d4f4YLZXmCbE1BAS', qr: 'assets/pay/usdt-trc20.png' },
    erc20: { label: 'Ethereum（ERC20）', address: '0x814e9778e915f738ab5ed1dfb79e6082c2b0a283', qr: 'assets/pay/usdt-erc20.png' }
  }
};
