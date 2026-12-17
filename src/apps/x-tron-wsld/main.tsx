import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import WsldApp from './WsldApp'

createXTronApp({ meta: app, component: WsldApp })
