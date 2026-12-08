# 自动化测试

在项目根目录运行：

```sh
node --test tests/game.test.cjs tests/motion.test.cjs tests/physics.test.cjs
```

测试覆盖游戏状态、四向重力与摇晃映射、果冻碰撞及稳定性。传感器使用模拟输入，真实手机体验仍需在设备上验证。
