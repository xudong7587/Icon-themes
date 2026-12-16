import {VERSION, initSDK} from '@sun-panel/micro-app';
import {appConfig} from '../config/app.config.js';
import {components} from '../config/components.config.js';
import {ThemeCard} from '@launcher';
import {ThemePicker} from './themes.js';

initSDK({translations: {'zh-CN':{appName:'Icon-themes'},'en-US':{appName:'Icon-themes'}}, defaultLocale: 'zh-CN', dev: false});
export default {
  appConfig: {...appConfig(__DOCK__,__MARKET_REPO__,__ACCOUNT_CATALOG__), apiVersion: VERSION, dev: false},
  components: {
    widgets: {'themes-card': {...components.widgets['themes-card'], component: ThemeCard}},
    pages: {'themes-picker': {...components.pages['themes-picker'], component: ThemePicker}}
  }
};
