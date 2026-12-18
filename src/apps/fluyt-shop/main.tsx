import { createFluytApp } from '@fluyt/app-kit'
import { app } from './app'
import ShopApp from './ShopApp'

createFluytApp({ meta: app, component: ShopApp })
