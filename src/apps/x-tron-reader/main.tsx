import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import BooksApp from './BooksApp'

createXTronApp({ meta: app, component: BooksApp })
