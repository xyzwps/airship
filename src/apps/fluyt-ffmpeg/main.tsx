import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import VcpApp from './VcpApp'

createFluytApp({ meta: app, component: VcpApp })
