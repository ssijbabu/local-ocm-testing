import React from 'react';
import ReactDOM from 'react-dom';
import type { AppMountParameters, CoreStart } from '../../../src/core/public';
import { App } from './components/App';
import { setCore } from './lib/api';
import type { BrowserConfig } from './plugin';

export const renderApp = (core: CoreStart, params: AppMountParameters, config: BrowserConfig) => {
  setCore(core, params, config);
  ReactDOM.render(<App history={params.history} />, params.element);
  return () => ReactDOM.unmountComponentAtNode(params.element);
};
