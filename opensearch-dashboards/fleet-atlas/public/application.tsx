import React from 'react';
import ReactDOM from 'react-dom';
import type { AppMountParameters, CoreStart } from '../../../src/core/public';
import { App } from './components/App';
import { setCore } from './lib/api';

export const renderApp = (core: CoreStart, params: AppMountParameters, config: { hubCluster: string; consoleApp: string }) => {
  setCore(core, params, config);
  ReactDOM.render(<App history={params.history} />, params.element);
  return () => ReactDOM.unmountComponentAtNode(params.element);
};
