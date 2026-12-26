# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["numpy==2.2.6", "pyerfa==2.0.1.5", "pyswisseph==2.10.3.2"]
# ///
"""独立核验用。只输出参考数值，不读取业务代码，不嵌入服务或 CLI。"""

import json
import math
from tempfile import TemporaryDirectory

import erfa
import swisseph as swe

SITES = [
    (39.9042, 116.4074), (22.3, 114.17433), (40.71, -74.0), (51.5, -0.1),
    (-33.86, 151.21), (0.0, 0.0), (60.0, 25.0), (69.6, 18.95),
]


def ascendants(ut):
    """用天顶向量与黄极向量的叉积求两平面的交线，选择朝东的一端。"""
    tt = ut + swe.deltat(ut)
    theta = erfa.gst06a(2451545.0, ut - 2451545.0, 2451545.0, tt - 2451545.0)
    epoch = (2451545.0, tt - 2451545.0)
    epsilon = erfa.obl06(*epoch) + erfa.nut06a(*epoch)[1]
    sin_e, cos_e = math.sin(epsilon), math.cos(epsilon)
    for lat, lon in SITES:
        az = theta + math.radians(lon)
        phi = math.radians(lat)
        x = math.cos(phi) * math.cos(az)
        y = math.cos(phi) * math.sin(az)
        z = math.sin(phi)
        dx, dy, dz = y * cos_e + z * sin_e, -x * cos_e, -x * sin_e
        if dy * math.cos(az) - dx * math.sin(az) < 0:
            dx, dy, dz = -dx, -dy, -dz
        angle = math.degrees(math.atan2(dy * cos_e + dz * sin_e, dx)) % 360
        yield lat, lon, swe.houses_ex(ut, lat, lon, b"E")[1][0], angle


def reference():
    terms, sky = [], []
    for year in range(1901, 2101):
        start = swe.julday(year, 1, 1, 0)
        for j in range(24):
            cross = swe.solcross_ut((285 + j * 15) % 360, start, swe.FLG_MOSEPH)
            terms.append([year, j, round((cross - 2440587.5) * 86400000), swe.deltat(cross) * 86400])
            start = cross + 1
            month, day, hour = 1 + j // 2, (1 if j % 2 == 0 else 16), (year + 7 * j) % 24
            ut = swe.julday(year, month, day, hour + 0.25)
            sky.append([year, month, day, hour, swe.time_equ(ut) * 86400, list(ascendants(ut))])
    return {"terms": terms, "sky": sky}


if __name__ == "__main__":
    with TemporaryDirectory() as path:
        swe.set_ephe_path(path)
        print(json.dumps(reference(), allow_nan=False))
