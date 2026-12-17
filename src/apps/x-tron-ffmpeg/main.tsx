import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import VcpApp from './VcpApp'

createXTronApp({ meta: app, component: VcpApp })
