import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import LifeApp from './LifeApp'

createFluytApp({ meta: app, component: LifeApp })
