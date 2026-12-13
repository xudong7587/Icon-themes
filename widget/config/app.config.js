export const config = {
  appJsonVersion: '1.1',
  author: 'sunny',
  microAppId: 'sunny-icon-themes',
  version: '1.3.0',
  entry: 'main.js',
  icon: 'icon.png',
  debug: false,
  appInfo: {appName: 'Icon-themes', description: '内置六套图标主题，直接在此浏览器切换，也可连接工作室制作新图标'},
  permissions: ['iframe'],
  networkDomains: [],
  dataNodes: {}
};

export function appConfig(dock,repo='') {
  const result=dock ? {
    ...config, microAppId: config.microAppId + '-dock',
    appInfo: {...config.appInfo, appName: 'Icon-themes · 悬浮版'}
  } : config;
  if (!repo) return result;
  return {...result,permissions:['iframe','network'],networkDomains:['raw.githubusercontent.com'],
    appInfo:{...result.appInfo,networkDescription:'打开市场时读取公开目录与预览，选择主题后下载已审核的图标。'}};
}
