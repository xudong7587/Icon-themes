export const config = {
  appJsonVersion: '1.1',
  author: 'sunny',
  microAppId: 'sunny-icon-themes',
  version: '1.8.10',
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
  return {...result,permissions:[...result.permissions,'network'],networkDomains:['icon-themes.dunn.fun','raw.githubusercontent.com'],
    appInfo:{...result.appInfo,networkDescription:'同步官方图标库，按需读取已审核的主题和缩略图。'}};
}
