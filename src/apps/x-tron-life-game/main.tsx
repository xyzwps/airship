import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import LifeApp from './LifeApp'

createXTronApp({ meta: app, component: LifeApp })
