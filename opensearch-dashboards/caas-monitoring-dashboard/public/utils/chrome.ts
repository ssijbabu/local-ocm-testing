import type { ChromeStart } from '../../../../src/core/public';
import { PLUGIN_NAME } from '../constants';

let chrome: ChromeStart | undefined;

export function setChrome(c: ChromeStart) {
  chrome = c;
}

// "CaaS Monitoring › <page>" in OpenSearch Dashboards' header, and the browser tab title.
export function setBreadcrumbs(pageTitle: string) {
  chrome?.setBreadcrumbs([{ text: PLUGIN_NAME }, { text: pageTitle }]);
  chrome?.docTitle.change([pageTitle, PLUGIN_NAME]);
}
