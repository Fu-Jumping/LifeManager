export const SITE_CONFIG = Object.freeze({
  brandName: '青竹',
  brandEnglish: 'Qingzhu',
  version: 'v1.0.0',
  platformSummary: 'Windows 10 / 11（64 位）',
  platformSummaryEn: 'Windows 10 / 11 (64-bit)',
  packageSize: '约 191 MB',
  packageSizeEn: '~191 MB',
  installerFileName: 'Qingzhu-Setup-1.0.0.exe',
  officialUrl: 'https://qingzhuapp.cn',
  githubRepoUrl: 'https://github.com/Fu-Jumping/LifeManager',
  githubReleasesUrl: 'https://github.com/Fu-Jumping/LifeManager/releases/latest',
  githubIssuesUrl: 'https://github.com/Fu-Jumping/LifeManager/issues',
  // 上线时只需填入真实直链，对应通道会自动转为可点击的主力下载按钮。
  downloadChannels: [
    {
      id: 'domestic-direct',
      title: '国内高速直链',
      badge: '国内推荐',
      description: '备案完成并上传对象存储后自动启用，满速直连。',
      url: '',
      actionText: '高速下载安装包',
    },
    {
      id: 'domestic-drive',
      title: '国内网盘分流',
      badge: '免加速备用',
      description: '填入夸克或 123 云盘分享链接后自动启用。',
      url: '',
      actionText: '前往网盘下载',
    },
    {
      id: 'github-releases',
      title: 'GitHub 官方发布页',
      badge: '开源直链',
      description: '与代码仓库同步发布安装包和更新日志，当前可直接下载。',
      url: 'https://github.com/Fu-Jumping/LifeManager/releases/latest',
      actionText: '前往 GitHub 下载',
    },
  ],
  // 拿到备案号后填在此处，页脚自动展示；留空时不渲染虚假占位。
  filing: {
    icpNumber: '',
    icpUrl: 'https://beian.miit.gov.cn/',
    policeRecordNumber: '',
    policeRecordCode: '',
  },
});
