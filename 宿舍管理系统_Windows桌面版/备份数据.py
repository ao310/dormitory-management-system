# -*- coding: utf-8 -*-
"""把单一数据文件「宿舍数据.db」做一致性备份，保留最近 30 份"""
import os
import sqlite3
import datetime

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "宿舍数据.db")
BAK_DIR = os.path.join(BASE, "备份")

if not os.path.exists(SRC):
    print("[错误] 未找到数据文件：%s" % SRC)
    print("请先启动一次系统，程序会自动创建数据文件。")
    raise SystemExit(1)

os.makedirs(BAK_DIR, exist_ok=True)
ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
dst = os.path.join(BAK_DIR, "宿舍数据_%s.db" % ts)

src = sqlite3.connect(SRC)
out = sqlite3.connect(dst)
try:
    src.backup(out)
finally:
    out.close()
    src.close()

print("[成功] 备份已生成：%s" % dst)
print("文件大小：%.1f KB" % (os.path.getsize(dst) / 1024.0))

files = sorted(f for f in os.listdir(BAK_DIR) if f.startswith("宿舍数据_") and f.endswith(".db"))
for old in files[:-30]:
    os.remove(os.path.join(BAK_DIR, old))
print("备份目录保留最近 %d 份。" % min(len(files), 30))
