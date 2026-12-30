# -*- coding: utf-8 -*-
"""宿舍人员登记与用电/维修管理系统 — 零依赖本地服务
全部数据只保存在程序根目录"宿舍数据.db"这一个文件里，自动建表，不联网、不上传。
支持 Windows 双击启动与服务器开机自启，电脑端与手机端同一入口。
"""
import json
import os
import socket
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

# Windows 内置版 Python 的 ._pth 不会把脚本目录加入模块搜索路径，需显式补上
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import model

STATIC_DIR = os.path.join(model.BASE_DIR, "static")
MAX_BODY = 25 * 1024 * 1024


def json_out(handler, obj, status=200):
    body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def get_token(handler):
    return handler.headers.get("X-Token") or ""


def query_dict(qs):
    return {k: v[0] if len(v) == 1 else v for k, v in qs.items()}


def dispatch(method, path, params, body, handler):
    conn = model.connect()
    token = get_token(handler)
    user = model.auth_token(conn, token)
    try:
        # 登录 / 公共
        if path == "/api/auth/login" and method == "POST":
            res = model.login(conn, body.get("username"), body.get("password"))
            model.audit(conn, res["user"], "登录成功", res["user"]["username"])
            conn.commit()
            return res
        if path == "/api/config/public" and method == "GET":
            return {"name": "宿舍人员登记与用电/维修管理系统", "version": "V1.0",
                    "roles": model.ROLES, "permissions": model.PERMISSIONS,
                    "demo": model.get_config(conn).get("demo_seeded") == "1"}
        if not user:
            raise model.BizError("登录已过期，请重新登录")

        if path == "/api/auth/logout" and method == "POST":
            model.logout(conn, token)
            return {"ok": True}
        if path == "/api/auth/me" and method == "GET":
            return {"user": user, "permissions": model.perms_for(user["role"]), "roles": model.ROLES}
        if path == "/api/auth/password" and method == "POST":
            model.change_password(conn, user, body.get("old_password"), body.get("new_password"))
            return {"ok": True}
        if path == "/api/bootstrap" and method == "GET":
            cfg = model.get_config(conn)
            return {
                "user": user, "roles": model.ROLES, "dict": model.get_dict(conn),
                "config": cfg, "permissions": model.perms_for(user["role"]),
                "month": model.this_month(), "today": model.today(),
                "dashboard": model.dashboard(conn, user),
                "repair_deadlines": {k: cfg.get("repair_hours_" + k) for k in model.get_dict(conn, "D8")},
            }

        # 看板 / 统计
        if path == "/api/dashboard" and method == "GET":
            return model.dashboard(conn, user)
        if path == "/api/statistics" and method == "GET":
            return model.statistics(conn, user)

        # 空间档案：区域 → 楼层 → 房间 → 房间台账
        if path == "/api/space/tree" and method == "GET":
            return model.space_tree(conn, user)
        if path == "/api/area/save" and method == "POST":
            return model.save_area(conn, user, body)
        if path == "/api/area/delete" and method == "POST":
            model.delete_area(conn, user, body.get("area_id"))
            return {"ok": True}
        if path == "/api/floor/save" and method == "POST":
            return model.save_floor(conn, user, body)
        if path == "/api/floor/delete" and method == "POST":
            model.delete_floor(conn, user, body.get("floor_id"))
            return {"ok": True}
        if path == "/api/room/field" and method == "POST":
            return model.room_field(conn, user, body)
        if path == "/api/room_type/save" and method == "POST":
            return model.save_room_type(conn, user, body)
        if path == "/api/room/assets" and method == "GET":
            return model.room_assets(conn, params.get("room_no"))
        if path == "/api/asset/save" and method == "POST":
            return model.save_asset(conn, user, body)
        if path == "/api/asset/delete" and method == "POST":
            model.delete_asset(conn, user, body.get("asset_id"))
            return {"ok": True}
        if path == "/api/asset/template" and method == "POST":
            return model.apply_asset_template(conn, user, body.get("room_no"), body.get("names"))

        # 房间 / 床位
        if path == "/api/rooms" and method == "GET":
            return {"items": model.rows_to_list(conn.execute(
                """SELECT r.*, a.area_name, f.floor_name, f.floor_no AS floor_no
                   FROM dorm_room r LEFT JOIN dorm_area a ON a.area_id=r.area_id
                   LEFT JOIN dorm_floor f ON f.floor_id=r.floor_id ORDER BY r.room_no"""))}
        if path == "/api/beds" and method == "GET":
            rn = params.get("room_no")
            sql = "SELECT b.*, s.person_name, s.check_in_date FROM dorm_bed b LEFT JOIN dorm_stay s ON s.room_no=b.room_no AND s.bed_no=b.bed_no AND (s.check_out_date IS NULL OR s.check_out_date='')"
            args = []
            if rn:
                sql += " WHERE b.room_no=?"
                args.append(rn)
            sql += " ORDER BY b.room_no, b.bed_no"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/room/save" and method == "POST":
            return model.save_room(conn, user, body)
        if path == "/api/room/delete" and method == "POST":
            model.delete_room(conn, user, body.get("room_no"))
            return {"ok": True}

        # 人员
        if path == "/api/persons" and method == "GET":
            q = (params.get("q") or "").strip()
            sql = "SELECT * FROM dorm_person"
            args = []
            if q:
                sql += " WHERE person_name LIKE ? OR company LIKE ? OR mobile LIKE ?"
                args = ["%" + q + "%"] * 3
            sql += " ORDER BY person_id DESC LIMIT 500"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/person/save" and method == "POST":
            return model.save_person(conn, user, body)

        # 入住 / 退宿 / 调宿
        if path == "/api/stays" and method == "GET":
            sql = """SELECT s.*, p.gender, p.mobile, p.person_tag FROM dorm_stay s
                     LEFT JOIN dorm_person p ON p.person_id=s.person_id WHERE 1=1"""
            args = []
            status = params.get("status") or "在住"
            if status and status != "全部":
                sql += " AND s.stay_status=?"
                args.append(status)
            for key, col in [("room_no", "s.room_no"), ("company", "s.company"), ("q", "s.person_name")]:
                if params.get(key):
                    sql += " AND %s LIKE ?" % col
                    args.append("%" + params[key] + "%")
            sql += " ORDER BY s.check_in_date DESC LIMIT 1000"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/stay/save" and method == "POST":
            return model.save_stay(conn, user, body)
        if path == "/api/stay/checkout" and method == "POST":
            model.check_out(conn, user, body.get("stay_id"), body)
            return {"ok": True}
        if path == "/api/transfer" and method == "POST":
            return model.transfer(conn, user, body)
        if path == "/api/transfers" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM dorm_transfer ORDER BY transfer_date DESC LIMIT 300"))}
        if path == "/api/person/trace" and method == "GET":
            pid = params.get("person_id")
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM dorm_stay WHERE person_id=? ORDER BY check_in_date", (pid,)))}

        # 用电填报与审核
        if path == "/api/electric_reports" and method == "GET":
            sql = "SELECT * FROM dorm_electric_report WHERE 1=1"
            args = []
            if params.get("bill_month"):
                sql += " AND bill_month=?"
                args.append(params["bill_month"])
            if params.get("status"):
                sql += " AND status=?"
                args.append(params["status"])
            sql += " ORDER BY bill_month DESC, room_no"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/electric_report/save" and method == "POST":
            return model.save_electric_report(conn, user, body)
        if path == "/api/water_reports" and method == "GET":
            sql = "SELECT * FROM dorm_water_report WHERE 1=1"
            args = []
            if params.get("bill_month"):
                sql += " AND bill_month=?"
                args.append(params["bill_month"])
            if params.get("status"):
                sql += " AND status=?"
                args.append(params["status"])
            sql += " ORDER BY bill_month DESC, room_no"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/water_report/save" and method == "POST":
            return model.save_water_report(conn, user, body)
        if path in ("/api/electric_report/review", "/api/utility_report/review") and method == "POST":
            return model.review_utility_report(conn, user, body)

        # 水电账单
        if path == "/api/bills" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM dorm_utility_bill ORDER BY bill_month DESC"))}
        if path == "/api/bill/details" and method == "GET":
            bid = params.get("bill_id")
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM dorm_utility_detail WHERE bill_id=? ORDER BY room_no, detail_id", (bid,)))}
        if path == "/api/bill/open" and method == "POST":
            return model.open_billing_period(conn, user, body)
        if path == "/api/bill/build" and method == "POST":
            model.build_bill_details(conn, user, body.get("bill_month"), bool(body.get("import_approved_kwh", True)))
            return {"ok": True}
        if path == "/api/bill/detail_days" and method == "POST":
            model.update_detail_days(conn, user, body.get("detail_id"), body.get("days"))
            return {"ok": True}
        if path == "/api/bill/status" and method == "POST":
            model.set_bill_status(conn, user, body.get("bill_id"), body.get("status"))
            return {"ok": True}

        # 维修
        if path == "/api/repairs" and method == "GET":
            model.refresh_overdue(conn)
            sql = "SELECT * FROM dorm_repair WHERE 1=1"
            args = []
            if params.get("status"):
                sql += " AND status=?"
                args.append(params["status"])
            if params.get("category"):
                sql += " AND category=?"
                args.append(params["category"])
            sql += " ORDER BY overdue DESC, CASE status WHEN '待处理' THEN 0 WHEN '处理中' THEN 1 ELSE 2 END, deadline ASC"
            return {"items": model.rows_to_list(conn.execute(sql, args))}
        if path == "/api/repair/save" and method == "POST":
            return model.save_repair(conn, user, body)
        if path == "/api/repair/close" and method == "POST":
            model.close_repair(conn, user, body.get("repair_id"), body)
            return {"ok": True}

        # 记录维护：编辑与删除
        if path == "/api/stay/update" and method == "POST":
            return model.update_stay(conn, user, body)
        if path == "/api/record/delete" and method == "POST":
            return model.delete_record(conn, user, body)

        # 字典 / 配置 / 账号 / 审计
        if path == "/api/dict" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM sys_dict ORDER BY dict_code, sort_no"))}
        if path == "/api/dict/save" and method == "POST":
            model.save_dict_item(conn, user, body)
            return {"ok": True}
        if path == "/api/config" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM sys_config ORDER BY cfg_key"))}
        if path == "/api/config/save" and method == "POST":
            model.save_config(conn, user, body)
            return {"ok": True}
        if path == "/api/users" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT user_id,username,display_name,role,enabled,create_time,last_login FROM sys_user ORDER BY user_id"))}
        if path == "/api/user/save" and method == "POST":
            model.save_user(conn, user, body)
            return {"ok": True}
        if path == "/api/user/reset_pwd" and method == "POST":
            model.reset_user_password(conn, user, body.get("user_id"), body.get("password"))
            return {"ok": True}
        if path == "/api/user/toggle" and method == "POST":
            model.toggle_user(conn, user, body.get("user_id"), bool(body.get("enabled")))
            return {"ok": True}
        if path == "/api/audit" and method == "GET":
            return {"items": model.rows_to_list(conn.execute("SELECT * FROM sys_audit_log ORDER BY log_id DESC LIMIT 200"))}
        if path == "/api/system/clear_demo" and method == "POST":
            model.clear_demo_data(conn, user)
            return {"ok": True}

        # 导出
        if path.startswith("/api/export/") and method == "GET":
            kind = path.split("/")[-1]
            exports = {
                "rooms": (["房间号", "楼层", "房间类型", "床位数", "性别限制", "房间状态", "已住人数", "可住床位数", "水可用", "电可用", "无线名称", "无线密码", "房间说明"],
                          ["room_no", "floor", "room_type", "bed_total", "gender_limit", "room_status", "occupied", "available", "water_available", "power_available", "wifi_ssid", "wifi_pwd", "remark"],
                          "SELECT room_no, floor, room_type, bed_total, gender_limit, room_status, occupied, available, water_available, power_available, wifi_ssid, wifi_pwd, remark FROM dorm_room ORDER BY room_no"),
                "stays": (["记录ID", "人员ID", "姓名", "劳务公司", "房间号", "床位序号", "入住日期", "退宿日期", "入住状态", "入住类型", "退宿原因", "备注"],
                          ["stay_id", "person_id", "person_name", "company", "room_no", "bed_no", "check_in_date", "check_out_date", "stay_status", "stay_type", "leave_reason", "remark"],
                          "SELECT stay_id, person_id, person_name, company, room_no, bed_no, check_in_date, check_out_date, stay_status, stay_type, leave_reason, remark FROM dorm_stay ORDER BY check_in_date DESC"),
                "persons": (["人员ID", "姓名", "性别", "劳务公司", "人员编号", "手机号", "身份证号", "人员状态", "备注"],
                            ["person_id", "person_name", "gender", "company", "person_tag", "mobile", "id_card", "person_status", "remark"],
                            "SELECT person_id, person_name, gender, company, person_tag, mobile, id_card, person_status, remark FROM dorm_person ORDER BY person_id"),
                "repairs": (["维修ID", "房间号", "大类", "紧急程度", "水电状态", "问题描述", "状态", "时限小时", "截止时间", "是否超时", "处理人", "处理结果", "登记人", "登记时间"],
                            ["repair_id", "room_no", "category", "urgency", "utility_status", "problem", "status", "limit_hours", "deadline", "overdue", "handler", "result", "reporter", "create_time"],
                            "SELECT repair_id, room_no, category, urgency, utility_status, problem, status, limit_hours, deadline, overdue, handler, result, reporter, create_time FROM dorm_repair ORDER BY repair_id DESC"),
                "electric": (["账期", "区域", "房间号", "用电量", "备注", "填报人", "填报时间", "审核状态", "审核人", "审核时间", "审核说明"],
                             ["bill_month", "area_name", "room_no", "kwh", "remark", "reporter", "report_time", "status", "reviewer", "review_time", "review_note"],
                             """SELECT e.bill_month, a.area_name, e.room_no, e.kwh, e.remark, e.reporter, e.report_time,
                                e.status, e.reviewer, e.review_time, e.review_note
                                FROM dorm_electric_report e LEFT JOIN dorm_room r ON r.room_no=e.room_no
                                LEFT JOIN dorm_area a ON a.area_id=r.area_id ORDER BY e.bill_month DESC, e.room_no"""),
                "water": (["账期", "区域", "房间号", "用水量", "备注", "填报人", "填报时间", "审核状态", "审核人", "审核时间", "审核说明"],
                          ["bill_month", "area_name", "room_no", "m3", "remark", "reporter", "report_time", "status", "reviewer", "review_time", "review_note"],
                          """SELECT w.bill_month, a.area_name, w.room_no, w.m3, w.remark, w.reporter, w.report_time,
                             w.status, w.reviewer, w.review_time, w.review_note
                             FROM dorm_water_report w LEFT JOIN dorm_room r ON r.room_no=w.room_no
                             LEFT JOIN dorm_area a ON a.area_id=r.area_id ORDER BY w.bill_month DESC, w.room_no"""),
                "space": (["区域", "区域编码", "楼层", "房间号", "房间类型", "居住属性", "人数上限", "已住", "可住", "房间状态", "水", "电", "启用台账项", "无线名称", "无线密码", "说明"],
                          ["area_name", "area_code", "floor_name", "room_no", "room_type", "gender_limit", "bed_total", "occupied", "available", "room_status", "water_available", "power_available", "asset_used", "wifi_ssid", "wifi_pwd", "remark"],
                          """SELECT a.area_name, a.area_code, f.floor_name, r.room_no, r.room_type, r.gender_limit,
                             r.bed_total, r.occupied, r.available, r.room_status, r.water_available, r.power_available,
                             (SELECT COUNT(*) FROM dorm_room_asset x WHERE x.room_no=r.room_no AND x.is_used=1) AS asset_used,
                             r.wifi_ssid, r.wifi_pwd, r.remark
                             FROM dorm_room r LEFT JOIN dorm_area a ON a.area_id=r.area_id
                             LEFT JOIN dorm_floor f ON f.floor_id=r.floor_id ORDER BY a.sort_no, f.floor_no, r.room_no"""),
                "assets": (["房间号", "台账项", "分类", "规格", "数量", "单位", "是否配置使用", "状态", "配置日期", "备注"],
                           ["room_no", "asset_name", "asset_category", "spec", "qty", "unit", "is_used", "asset_status", "buy_date", "remark"],
                           "SELECT room_no, asset_name, asset_category, spec, qty, unit, is_used, asset_status, buy_date, remark FROM dorm_room_asset ORDER BY room_no, asset_category, asset_id"),
                "bills": (["账期", "房间号", "姓名", "劳务公司", "计费天数", "用电量", "用水量", "水电费", "公摊费", "水费", "合计", "手工调整"],
                          ["bill_month", "room_no", "person_name", "company", "bill_days", "kwh", "m3", "utility_fee", "share_fee", "water_fee", "total_fee", "adjust_flag"],
                          "SELECT b.bill_month, d.room_no, d.person_name, d.company, d.bill_days, d.kwh, d.m3, d.utility_fee, d.share_fee, d.water_fee, d.total_fee, d.adjust_flag FROM dorm_utility_detail d JOIN dorm_utility_bill b ON b.bill_id=d.bill_id ORDER BY b.bill_month DESC, d.room_no"),
            }
            if kind not in exports:
                raise model.BizError("不支持的导出类型")
            headers, fields, sql = exports[kind]
            data = model.rows_to_list(conn.execute(sql))
            text = model.export_csv(headers, data, fields)
            b = text.encode("utf-8")
            handler.send_response(200)
            handler.send_header("Content-Type", "text/csv; charset=utf-8")
            handler.send_header("Content-Disposition", 'attachment; filename="%s.csv"' % kind)
            handler.send_header("Content-Length", str(len(b)))
            handler.end_headers()
            handler.wfile.write(b)
            return None

        # 导入模板 / CSV 导入 / 批量调整
        if path == "/api/import/template" and method == "GET":
            kind = params.get("kind") or ""
            if kind not in model.EXPORT_TEMPLATES:
                raise model.BizError("不支持的导入类型")
            text = model.EXPORT_TEMPLATES[kind] + "\n"
            b = text.encode("utf-8")
            handler.send_response(200)
            handler.send_header("Content-Type", "text/csv; charset=utf-8")
            handler.send_header("Content-Disposition", 'attachment; filename="template_%s.csv"' % kind)
            handler.send_header("Content-Length", str(len(b)))
            handler.end_headers()
            handler.wfile.write(b)
            return None
        if path == "/api/import/csv" and method == "POST":
            return model.import_csv_data(conn, user, body.get("kind"), body.get("text") or "")
        if path == "/api/batch/update" and method == "POST":
            return model.batch_update(conn, user, body)
        if path == "/api/import/xlsx" and method == "POST":
            p = body.get("path") or ""
            if not os.path.isfile(p):
                raise model.BizError("文件不存在：" + p)
            return model.import_legacy_xlsx(conn, user, p)

        raise model.BizError("未知接口：" + path)
    finally:
        conn.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "DormSys/1.0"

    def log_message(self, fmt, *args):
        if "--verbose" in sys.argv:
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _handle(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        params = query_dict(parse_qs(parsed.query))
        if path.startswith("/api/"):
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            raw = self.rfile.read(min(length, MAX_BODY)) if length else b""
            body = {}
            if raw:
                try:
                    body = json.loads(raw.decode("utf-8-sig"))
                except Exception:
                    body = {}
                if not isinstance(body, dict):
                    body = {}
            try:
                res = dispatch(method, path, params, body, self)
                if res is not None:
                    json_out(self, {"ok": True, "data": res})
            except model.BizError as e:
                json_out(self, {"ok": False, "error": str(e)}, 400)
            except Exception as e:
                json_out(self, {"ok": False, "error": "服务器内部错误：%s" % e}, 500)
            return
        # 静态文件
        rel = "index.html" if path in ("/", "") else path.lstrip("/")
        full = os.path.abspath(os.path.join(STATIC_DIR, rel))
        if not full.startswith(os.path.abspath(STATIC_DIR) + os.sep) or not os.path.isfile(full):
            self.send_error(404)
            return
        ext = os.path.splitext(full)[1].lower()
        mime = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
                ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"}.get(ext, "application/octet-stream")
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        if rel == "sw.js":
            self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def main():
    required = [
        os.path.join(model.BASE_DIR, "model.py"),
        os.path.join(STATIC_DIR, "index.html"),
        os.path.join(STATIC_DIR, "app.js"),
        os.path.join(STATIC_DIR, "style.css"),
        os.path.join(STATIC_DIR, "sw.js"),
    ]
    missing = [p for p in required if not os.path.isfile(p)]
    if missing:
        print("启动失败：程序文件不完整，请重新解压整包，不要只复制单个文件。")
        for p in missing:
            print("  缺少：" + p)
        sys.exit(1)
    try:
        model.init_db()
    except Exception as e:
        print("启动失败：无法初始化数据库 宿舍数据.db：%s" % e)
        print("请确认程序文件夹可写，且没有其他程序正在占用数据库文件。")
        sys.exit(1)
    server = None
    port = 5000
    env_port = os.environ.get("PORT", "").strip()
    if env_port.isdigit():
        port = int(env_port)
        server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    else:
        for p in range(5000, 5010):
            try:
                server = ThreadingHTTPServer(("0.0.0.0", p), Handler)
                port = p
                break
            except OSError:
                continue
    if server is None:
        print("无法启动：5000-5009 端口均被占用")
        sys.exit(1)
    ip = lan_ip()
    print("=" * 62)
    print("  宿舍人员登记与用电/维修管理系统 已启动")
    print("  本机访问：http://127.0.0.1:%d" % port)
    print("  手机访问：http://%s:%d  (需与电脑在同一局域网)" % (ip, port))
    print("  数据位置：%s" % model.DB_PATH)
    print("  默认账号：admin/admin123  filler/filler123  reviewer/reviewer123  viewer/viewer123")
    print("  关闭本窗口即停止服务；数据已保存在本地，不会丢失。")
    print("=" * 62)
    if "--no-browser" not in sys.argv and not env_port:
        threading.Timer(1.2, lambda: webbrowser.open("http://127.0.0.1:%d" % port)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
