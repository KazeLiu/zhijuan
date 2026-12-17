// 迁移文件清单：按 version 升序执行，只追加、不改已执行过的 SQL。
// 迁移 SQL 以 TS 模块内联，保证随 Nitro 构建产物一起发布（设计 §10：不能靠开发目录的 SQL 文件运行生产服务）。
import type { Migration } from '../types'
import { migration as m001 } from './001-init'
import { migration as m002 } from './002-library'
import { migration as m003 } from './003-job-output'
import { migration as m004 } from './004-question-bank'
import { migration as m005 } from './005-exam-lifecycle'
import { migration as m006 } from './006-job-batches'
import { migration as m007 } from './007-bank-keys-and-regrading'
import { migration as m008 } from './008-bank-direct-activation'
import { migration as m009 } from './009-rolling-question-bank'
import { migration as m010 } from './010-bank-source-generation'
import { migration as m011 } from './011-bank-targeted-generation'
import { migration as m012 } from './012-blank-corrections'
import { migration as m013 } from './013-marked-source-rules'
import { migration as m014 } from './014-json-bank'
import { migration as m015 } from './015-bank-paper-sources'
import { migration as m016 } from './016-paper-layouts'
import { migration as m017 } from './017-rolling-paper-sources'
import { migration as m018 } from './018-practice-mistakes'
import { migration as m019 } from './019-personal-mistake-dismissals'

export const migrations: Migration[] = [m001, m002, m003, m004, m005, m006, m007, m008, m009, m010, m011, m012, m013, m014, m015, m016, m017, m018, m019]
