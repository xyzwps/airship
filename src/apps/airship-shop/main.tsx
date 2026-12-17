import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import ShopApp from './ShopApp'

createAirshipApp({ meta: app, component: ShopApp })
