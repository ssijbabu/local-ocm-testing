import React from 'react';
import ReactDOM from 'react-dom';
import type { AppMountParameters, CoreStart } from '../../../src/core/public';
import { App } from './components/App';
import { setHistory } from './shim/location';
import { setHttp } from './utils/useApi';
import { setAppBaseUrl } from './utils/utils.routing';
import { setChrome } from './utils/chrome';

export const renderApp = (core: CoreStart, params: AppMountParameters) => {
  setHttp(core.http);
  setChrome(core.chrome);
  setHistory(params.history);
  setAppBaseUrl(core.http.basePath.prepend(params.appBasePath));

  ReactDOM.render(<App history={params.history} />, params.element);
  return () => ReactDOM.unmountComponentAtNode(params.element);
};
