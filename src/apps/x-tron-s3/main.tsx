import { createXTronApp } from '@x-tron/app-kit'
import { app } from './app'
import S3App from './s3App'

createXTronApp({ meta: app, component: S3App })
