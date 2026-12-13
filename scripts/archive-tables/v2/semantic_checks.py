"""Conservative semantic guards for scanned statistical tables."""
from collections import defaultdict

def currency_allowed(measure, edition):
    # The 2001 issue still prints 1,000 F. 2002 is transitional.
    return not (measure == "value_100eur" and edition <= 2001 or
                measure == "value_1000bef" and edition >= 2003)

def repeated_month_keys(best, support, sources):
    """Quarantine single-PDF monthly readings when >=3 distinct volume months
    on the same source page repeat in a better-supported adjacent year.
    Do not infer a replacement or flag isolated coincidences."""
    groups = defaultdict(list)
    for k, v in best.items():
        product, measure, period = k
        if len(period) != 7 or support[k][0] != 1 or float(v) == 0:
            continue
        year = int(period[:4])
        for offset in (-1, 1):
            other = (product, measure, str(year + offset) + period[4:])
            if other not in best or support[other][0] < 2 or float(best[other]) != float(v):
                continue
            for pdf, page in sources[(k, v)]:
                groups[(pdf, page, year, year + offset)].append(k)
    return {k for group in groups.values()
            if len({k[2] for k in group if "1000" in k[1]}) >= 3 for k in group}
