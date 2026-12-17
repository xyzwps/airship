import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import ShopApp from './ShopApp'

createXTronApp({ meta: app, component: ShopApp })
