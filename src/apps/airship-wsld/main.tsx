import { createAirshipApp } from '@airship/app-kit'
import { app } from './app'
import WsldApp from './WsldApp'

createAirshipApp({ meta: app, component: WsldApp })
