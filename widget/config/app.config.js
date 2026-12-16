export const config = {
  appJsonVersion: '1.1',
  author: 'sunny',
  microAppId: 'sunny-icon-themes',
  version: '1.7.6',
  entry: 'main.js',
  icon: 'icon.png',
  debug: false,
  appInfo: {appName: 'Icon-themes', description: '按名称或功能挑选图标，切换主题时保留选择，也可连接自己的工作室'},
  permissions: ['iframe'],
  networkDomains: [],
  dataNodes: {}
};

export function appConfig(dock,repo='',share=false) {
  const result=dock ? {
    ...config, microAppId: config.microAppId + '-dock',
    appInfo: {...config.appInfo, appName: 'Icon-themes · 悬浮版'}
  } : config;
  const scoped=share?{...result,permissions:['iframe','dataNode'],
    dataNodes:{iconCatalog:{scope:'user',isPublic:false}}}:result;
  if (!repo) return scoped;
  return {...scoped,permissions:[...scoped.permissions,'network'],networkDomains:['raw.githubusercontent.com'],
    appInfo:{...result.appInfo,networkDescription:'打开市场时读取公开目录与预览，选择主题后下载已审核的图标。'}};
}
