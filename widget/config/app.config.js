export const config = {
  appJsonVersion: '1.1',
  author: 'sunny',
  microAppId: 'sunny-icon-themes',
  version: '1.7.8',
  entry: 'main.js',
  icon: 'icon.png',
  debug: false,
  appInfo: {appName: 'Icon-themes', description: '按名称或功能挑选图标，切换主题时保留选择，也可连接自己的工作室'},
  permissions: ['iframe','dataNode'],
  networkDomains: [],
  dataNodes: {iconCatalog:{scope:'user',isPublic:false}}
};

export function appConfig(dock,repo='') {
  const result=dock ? {
    ...config, microAppId: config.microAppId + '-dock',
    appInfo: {...config.appInfo, appName: 'Icon-themes · 悬浮版'}
  } : config;
  if (!repo) return result;
  return {...result,permissions:[...result.permissions,'network'],networkDomains:['raw.githubusercontent.com'],
    appInfo:{...result.appInfo,networkDescription:'在后台同步公开图标库，打开市场时读取社区目录与图标。'}};
}
