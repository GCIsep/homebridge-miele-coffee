import type { API } from 'homebridge';

import { MieleCoffeePlatform } from './platform.js';
import { PLATFORM_NAME } from './settings.js';

/** Registo da plataforma na Homebridge. */
export default (api: API) => {
  api.registerPlatform(PLATFORM_NAME, MieleCoffeePlatform);
};
