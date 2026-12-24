@echo off
chcp 65001 >nul
cd /d "%~dp0"
python -c "import PIL" >nul 2>&1
if errorlevel 1 (
  echo [苏小吴桌宠] 正在自动安装轻量图像处理组件 Pillow...
  python -m pip install -q pillow
)
python "%~dp0su_xiaowu_desktop_pet.pyw" --enable-autostart
if errorlevel 1 (
  echo [错误] 设置开机自启失败，请确认本机已安装 Python 3。
  pause
  exit /b 1
)
where pythonw >nul 2>&1
if %errorlevel%==0 (
  start "" pythonw "%~dp0su_xiaowu_desktop_pet.pyw"
) else (
  start "" python "%~dp0su_xiaowu_desktop_pet.pyw"
)
echo.
echo 苏小吴已启动并设为 Windows 开机永久常驻桌面！
timeout /t 3 >nul
