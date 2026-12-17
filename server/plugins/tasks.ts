import { startDeadlineSweeper } from '../tasks/deadline-sweeper'
import { startRollingSweeper } from '../tasks/rolling-sweeper'

/**
 * 后台任务启动（§11.2 / §11.3）：
 * - 截止自动交卷巡守：启动即跑一次，之后每秒
 * - 每日题库组卷巡守：启动即检查，之后每 15 秒检查
 */
export default defineNitroPlugin((nitroApp) => {
  const sweeper = startDeadlineSweeper()
  const rolling = startRollingSweeper()

  nitroApp.hooks.hook('close', () => {
    sweeper.stop()
    rolling.stop()
  })
})
