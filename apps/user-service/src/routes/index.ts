import { type Router } from 'express';
import { appConfig } from '@/constants';
import { authRouter } from './auth/controller';
import { profileRouter } from './profile/controller';
import { sessionRouter } from './session/controller';

type RouteInfo = {
  path: string;
  router: Router;
};

function generatePrefix(routeName: string) {
  return `/api/user${routeName}`;
}

const routesList: RouteInfo[] = [
  {
    path: generatePrefix(`/${appConfig.apiV1}/auth`),
    router: authRouter
  },
  {
    path: generatePrefix(`/${appConfig.apiV1}/profile`),
    router: profileRouter
  },
  {
    path: generatePrefix(`/${appConfig.apiV1}/sessions`),
    router: sessionRouter
  }
];

export { routesList };
