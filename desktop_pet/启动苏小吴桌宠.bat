@echo off
chcp 65001 >nul
cd /d "%~dp0"
python -c "import PIL" >nul 2>&1
if errorlevel 1 (
  echo [苏小吴桌宠] 正在自动安装轻量图像处理组件 Pillow...
  python -m pip install -q pillow
)
where pythonw >nul 2>&1
if %errorlevel%==0 (
  start "" pythonw "%~dp0su_xiaowu_desktop_pet.pyw"
) else (
  start "" python "%~dp0su_xiaowu_desktop_pet.pyw"
)
