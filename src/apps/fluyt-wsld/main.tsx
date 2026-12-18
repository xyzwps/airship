import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import WsldApp from './WsldApp'

createFluytApp({ meta: app, component: WsldApp })
