"""Descubrimiento de cámaras IP en red local mediante SADP (Hikvision), ONVIF WS-Discovery y escaneo TCP."""
from concurrent.futures import ThreadPoolExecutor, as_completed
import ipaddress
import re
import socket
import threading
import time
import uuid
import xml.etree.ElementTree as ET


SADP_MCAST_ADDR = ("239.255.255.250", 37020)
ONVIF_MCAST_ADDR = ("239.255.255.250", 3702)
MAX_XML_BYTES = 65536

_discover_lock = threading.Lock()
_discover_cache: dict[bool, tuple[float, dict]] = {}
DISCOVER_CACHE_TTL = 5.0


def _safe_xml_fromstring(text: str) -> ET.Element | None:
    """Parsea XML UDP bloqueando DOCTYPE/ENTITY (mitigación XXE/Billion Laughs)."""
    if not text or len(text) > MAX_XML_BYTES:
        return None
    upper = text.upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        return None
    try:
        return ET.fromstring(text)
    except ET.ParseError:
        return None


def _xml_text(root: ET.Element, tag_name: str) -> str:
    for elem in root.iter():
        local = elem.tag.split("}")[-1]
        if local.lower() == tag_name.lower() and elem.text:
            return elem.text.strip()
    return ""


def _build_rtsp_template(ip: str, vendor: str = "", rtsp_port: int = 554) -> str:
    v = (vendor or "").lower()
    if "hik" in v or "hilook" in v:
        return f"rtsp://admin:CLAVE@{ip}:{rtsp_port}/Streaming/Channels/101"
    if "dahua" in v:
        return f"rtsp://admin:CLAVE@{ip}:{rtsp_port}/cam/realmonitor?channel=1&subtype=0"
    return f"rtsp://admin:CLAVE@{ip}:{rtsp_port}/stream1"


def _get_local_ipv4s() -> list[str]:
    """Devuelve IPs locales priorizando la interfaz de salida principal sobre interfaces virtuales/Docker."""
    ordered: list[str] = []
    seen: set[str] = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        primary = s.getsockname()[0]
        s.close()
        if primary and not primary.startswith(("127.", "169.254.")):
            ordered.append(primary)
            seen.add(primary)
    except OSError:
        pass
    extras = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith(("127.", "169.254.")) and ip not in seen:
                extras.add(ip)
    except OSError:
        pass
    ordered.extend(sorted(extras))
    return ordered


def discover_sadp(timeout: float = 1.8) -> list[dict]:
    """Envía un Probe multicast SADP (Hikvision) y parsea las respuestas XML."""
    probe_uuid = str(uuid.uuid4()).upper()
    payload = (
        '<?xml version="1.0" encoding="utf-8"?>'
        f"<Probe><Uuid>{probe_uuid}</Uuid><Types>inquiry</Types></Probe>"
    ).encode("utf-8")

    results = []
    seen_ips = set()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 4)
        sock.settimeout(0.35)
        sock.sendto(payload, SADP_MCAST_ADDR)

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                data, addr = sock.recvfrom(8192)
            except socket.timeout:
                continue
            except OSError:
                break
            text = data.decode("utf-8", errors="ignore").strip()
            root = _safe_xml_fromstring(text)
            if root is None:
                continue

            ip = _xml_text(root, "IPv4Address") or addr[0]
            if not ip or ip in seen_ips:
                continue
            seen_ips.add(ip)

            model = _xml_text(root, "DeviceDescription") or _xml_text(root, "DeviceType") or "Hikvision"
            mac = _xml_text(root, "MAC")
            serial = _xml_text(root, "DeviceSN")
            mask = _xml_text(root, "IPv4SubnetMask")
            gateway = _xml_text(root, "IPv4Gateway")
            http_port = _xml_text(root, "HttpPort") or "80"
            sdk_port = _xml_text(root, "CommandPort") or "8000"
            activated = _xml_text(root, "Activated")

            results.append({
                "ip": ip,
                "protocol": "SADP",
                "vendor": "Hikvision",
                "model": model,
                "mac": mac,
                "serial": serial,
                "mask": mask,
                "gateway": gateway,
                "http_port": int(http_port) if http_port.isdigit() else 80,
                "sdk_port": int(sdk_port) if sdk_port.isdigit() else 8000,
                "rtsp_port": 554,
                "activated": activated,
                "rtsp_template": _build_rtsp_template(ip, "hikvision", 554),
            })
    except OSError:
        pass
    finally:
        sock.close()
    return results


def discover_onvif(timeout: float = 1.8) -> list[dict]:
    """Envía un WS-Discovery Probe ONVIF y recoge dispositivos compatibles."""
    msg_id = f"uuid:{uuid.uuid4()}"
    payload = (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" '
        'xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" '
        'xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" '
        'xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
        "<e:Header>"
        f"<w:MessageID>{msg_id}</w:MessageID>"
        "<w:To e:mustUnderstand=\"true\">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
        "<w:Action a:mustUnderstand=\"true\" xmlns:a=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\">"
        "http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action>"
        "</e:Header>"
        "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body>"
        "</e:Envelope>"
    ).encode("utf-8")

    results = []
    seen_ips = set()
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 4)
        sock.settimeout(0.35)
        sock.sendto(payload, ONVIF_MCAST_ADDR)

        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                data, addr = sock.recvfrom(16384)
            except socket.timeout:
                continue
            except OSError:
                break
            text = data.decode("utf-8", errors="ignore").strip()
            root = _safe_xml_fromstring(text)
            if root is None:
                continue

            xaddrs = _xml_text(root, "XAddrs")
            scopes = _xml_text(root, "Scopes")
            ip = addr[0]
            m_ip = re.search(r"https?://(\d+\.\d+\.\d+\.\d+)(?::(\d+))?", xaddrs)
            http_port = 80
            if m_ip:
                ip = m_ip.group(1)
                if m_ip.group(2):
                    http_port = int(m_ip.group(2))

            if ip in seen_ips:
                continue
            seen_ips.add(ip)

            model = ""
            vendor = "ONVIF"
            for scope in scopes.split():
                if "/hardware/" in scope.lower():
                    model = scope.split("/")[-1]
                elif "/name/" in scope.lower() and not model:
                    model = scope.split("/")[-1]
            if "hik" in scopes.lower() or "hik" in model.lower():
                vendor = "Hikvision"
            elif "dahua" in scopes.lower() or "dh-" in model.lower():
                vendor = "Dahua"

            results.append({
                "ip": ip,
                "protocol": "ONVIF",
                "vendor": vendor,
                "model": model or "Cámara ONVIF",
                "mac": "",
                "serial": "",
                "mask": "",
                "gateway": "",
                "http_port": http_port,
                "sdk_port": None,
                "rtsp_port": 554,
                "activated": "",
                "xaddrs": xaddrs,
                "rtsp_template": _build_rtsp_template(ip, vendor, 554),
            })
    except OSError:
        pass
    finally:
        sock.close()
    return results


def _probe_host_ports(ip: str, timeout: float = 0.28) -> dict | None:
    open_ports = []
    for port in (554, 8000, 37777, 80):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(timeout)
        try:
            if s.connect_ex((ip, port)) == 0:
                open_ports.append(port)
        except OSError:
            pass
        finally:
            s.close()

    # Solo reportar si expone RTSP (554) o puertos SDK de cámaras (8000 Hikvision / 37777 Dahua)
    if not any(p in open_ports for p in (554, 8000, 37777)):
        return None

    vendor = "Genérica RTSP"
    if 8000 in open_ports:
        vendor = "Hikvision"
    elif 37777 in open_ports:
        vendor = "Dahua"

    return {
        "ip": ip,
        "protocol": "TCP",
        "vendor": vendor,
        "model": f"Dispositivo {vendor}",
        "mac": "",
        "serial": "",
        "mask": "",
        "gateway": "",
        "http_port": 80 if 80 in open_ports else None,
        "sdk_port": 8000 if 8000 in open_ports else (37777 if 37777 in open_ports else None),
        "rtsp_port": 554 if 554 in open_ports else 554,
        "open_ports": open_ports,
        "activated": "",
        "rtsp_template": _build_rtsp_template(ip, vendor, 554),
    }


def discover_subnet_rtsp(local_ips: list[str], max_workers: int = 64) -> list[dict]:
    """Escanea la subred /24 principal en busca de puertos RTSP/SDK abiertos."""
    if not local_ips:
        return []
    primary = local_ips[0]
    try:
        net = ipaddress.ip_network(f"{primary}/24", strict=False)
    except ValueError:
        return []

    hosts = [str(h) for h in net.hosts() if str(h) != primary]
    found = []
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {pool.submit(_probe_host_ports, h): h for h in hosts}
        for fut in as_completed(futures):
            res = fut.result()
            if res:
                found.append(res)
    return found


def discover_cameras(include_subnet_scan: bool = True) -> dict:
    """Ejecuta descubrimiento SADP + ONVIF (+ escaneo TCP opcional) serializado y con caché corto."""
    now = time.monotonic()
    with _discover_lock:
        cached = _discover_cache.get(include_subnet_scan)
        if cached and (now - cached[0]) < DISCOVER_CACHE_TTL:
            return cached[1]

        t0 = time.monotonic()
        local_ips = _get_local_ipv4s()

        sadp_list: list[dict] = []
        onvif_list: list[dict] = []
        tcp_list: list[dict] = []

        with ThreadPoolExecutor(max_workers=3) as pool:
            f_sadp = pool.submit(discover_sadp)
            f_onvif = pool.submit(discover_onvif)
            f_tcp = pool.submit(discover_subnet_rtsp, local_ips) if include_subnet_scan else None
            sadp_list = f_sadp.result()
            onvif_list = f_onvif.result()
            if f_tcp is not None:
                tcp_list = f_tcp.result()

        merged: dict[str, dict] = {}
        for item in sadp_list + onvif_list + tcp_list:
            ip = item["ip"]
            if ip not in merged:
                merged[ip] = {**item, "protocols": [item["protocol"]]}
            else:
                cur = merged[ip]
                if item["protocol"] not in cur["protocols"]:
                    cur["protocols"].append(item["protocol"])
                for field in ("mac", "serial", "mask", "gateway", "activated", "xaddrs"):
                    if not cur.get(field) and item.get(field):
                        cur[field] = item[field]
                if cur.get("vendor") in ("", "ONVIF", "Genérica RTSP") and item.get("vendor"):
                    cur["vendor"] = item["vendor"]
                    cur["rtsp_template"] = _build_rtsp_template(ip, cur["vendor"], cur.get("rtsp_port") or 554)
                if cur.get("model", "").startswith("Dispositivo") and item.get("model"):
                    cur["model"] = item["model"]
                if item.get("open_ports"):
                    cur["open_ports"] = item["open_ports"]

        devices = sorted(merged.values(), key=lambda d: tuple(int(x) for x in d["ip"].split(".")) if d["ip"].count(".") == 3 else (999,))
        result = {
            "devices": devices,
            "local_ips": local_ips,
            "elapsed_ms": int((time.monotonic() - t0) * 1000),
        }
        _discover_cache[include_subnet_scan] = (time.monotonic(), result)
        return result
