import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import FluytIconApp from './FluytIconApp'

createFluytApp({ meta: app, component: FluytIconApp })
