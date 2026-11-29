"""Version-bound templates for scanned Statbel tables.

Geometry is calibrated from the archived pages, not their numerical values.
Two OCR readings are retained, and no disagreement is silently resolved.
"""
import csv
import io
import re
import subprocess
import tempfile
from pathlib import Path
from PIL import Image, ImageOps

# Source hash, one-based PDF page, calibrated column cuts (points), row centres.
# The same document URL may later serve another version; never reuse these
# coordinates on a different document hash.
TEMPLATES = {
 ("1231f2283d5d930001a8d0bca9cd681e4cffe929db767667bd5ef2699ac63db9",11):
  ("inland-2000",[38,78,130,167,218,258,303,332,372,414,458,487,531,566],[
   ("total",[225.9,246.1,266.3,286.4,306.5,326.7,346.8,367,387.1,407.2,427.4]),
   ("domestic",[467.7,487.8,508,528.2,548.4,568.6,588.9,608.9,629.3,649.6,669.8])]),
 ("6ff9735401c261fbbe126b13b62d6602810f5993f626ec6e2116aefbc3656e7b",10):
  ("inland-2006",[59,94,134,168,210,247,288,315,351,388,428,457,497,529],[
   ("total",[217.2,227.4,237.6,247.7,257.8,267.9,278,288,298,308,318,328.1]),
   ("domestic",[373.2,383.4,393.6,403.8,414,424.1,434.2,444.3,454.3,464.4,474.5,484.6])]),
 ("f274f9463e4f4c47de092fb6626429c44bb2565c8d36a11c9c1a3261cdd6849f",8):
  ("television-1983",[40,79,125,166,207,248,290,331,374,416,467,498,560],[
   ("total",[157.3,168.9,180.7,192.4,204.1,215.8,227.6,239.3,250.8,262.6,272.4]),
   ("residential-and-business",[313.2,325.1,336.8,348.7,360.2,372,383.8,395.4,407.1,418.9,431.8]),
   ("portable",[458,469.6,481.3,493]),
   ("automobile",[574.9,586.7,598.5,610.2,621.8,633.4,645.1,656.8,668.5,680.1,691.8])]),
 ("ff50fbfc310af055126612b8248f4fb5dff4e27d8be83e43166159eef5d845db",8):
  ("television-1987",[35,66,110,155,199,243,289,332,376,420,476,506,560],[
   ("total",[189.9,196.2,202.4,208.6,214.8,221.1,227.2,233.5,239.6,245.9,251.9]),
   ("residential",[289.5,295.8,302.1,308.4,314.6,320.9,327.1,333.3,339.6,345.8,352.1]),
   ("commercial",[389.2,395.2,401.4,407.6,413.8,420,426.1,432.5,438.7,444.8,451.1]),
   ("professional",[488.6,494.7,500.9,507.2,513.5,519.7,526,532.2,538.4,544.6,550.5]),
   ("automobile",[588,593.7,600.4,606.6,612.8,619,625.1,630.8,637.7,643.9,649.9])])
}


def row_edges(centres):
    return [centres[0]-(centres[1]-centres[0])/2,
            *[(a+b)/2 for a,b in zip(centres,centres[1:])],
            centres[-1]+(centres[-1]-centres[-2])/2]


def word_cells(words,cuts,ys):
    """Preserve tokens exactly; ambiguous crossing tokens are recorded."""
    rows=[[[] for _ in range(len(cuts)-1)] for _ in range(len(ys)-1)]
    crossings=[]
    for w in words:
        x=(w["x0"]+w["x1"])/2
        y=(w["top"]+w["bottom"])/2
        r=next((i for i in range(len(ys)-1) if ys[i]<=y<ys[i+1]),None)
        c=next((i for i in range(len(cuts)-1) if cuts[i]<=x<cuts[i+1]),None)
        if r is None or c is None:
            continue
        if w["x0"]<cuts[c]-1 or w["x1"]>cuts[c+1]+1:
            crossings.append({"row":r+1,"column":c+1,"word":w})
        rows[r][c].append(w)
    return [[(" ".join(w["text"] for w in sorted(cell,key=lambda w:w["x0"])) or None)
             for cell in row] for row in rows],crossings


def ocr_column(image,cut,ys,scale):
    """Re-read disjoint cell crops as a single column image. Layout-specific
    numeric recognition is an alternative, not a correction of the source."""
    a,b=cut
    crops=[]
    for top,bottom in zip(ys,ys[1:]):
        # Trim the very edge of each cell to reduce printed rule artifacts.
        bounds=(round((a+.5)*scale),round((top+.25)*scale),
                round((b-.5)*scale),round((bottom-.25)*scale))
        crop=ImageOps.autocontrast(image.crop(bounds).convert("L"))
        crops.append(crop)
    width=max(c.width for c in crops)+24
    stride=max(c.height for c in crops)+24
    mosaic=Image.new("L",(width,stride*len(crops)),255)
    for i,crop in enumerate(crops):
        mosaic.paste(crop,(12,i*stride+(stride-crop.height)//2))
    with tempfile.TemporaryDirectory() as tmp:
        path=Path(tmp)/"column.png"
        mosaic.save(path)
        res=subprocess.run(["tesseract",str(path),"stdout","-l","eng","--psm","6",
                            "-c","tessedit_char_whitelist=0123456789.,-%","tsv"],
                           capture_output=True,text=True,encoding="utf-8",timeout=30,check=True)
    words=[[] for _ in crops]
    for r in csv.DictReader(io.StringIO(res.stdout),delimiter="\t",quoting=csv.QUOTE_NONE):
        if r["level"]!="5" or not r["text"].strip():
            continue
        idx=int((int(r["top"])+int(r["height"])/2)//stride)
        if 0<=idx<len(words):
            words[idx].append((int(r["left"]),r["text"],float(r["conf"])))
    return [(" ".join(w[1] for w in sorted(ws)) or None,
             min((w[2] for w in ws),default=None)) for ws in words]


def template_tables(page,words,digest):
    template=TEMPLATES.get((digest,page.page_number))
    if not template:
        return []
    name,cuts,sections=template
    # Match the coordinate system of the original calibration.
    if cuts[-1]>page.width or max(c[-1] for _,c in sections)>page.height:
        raise ValueError("template/page geometry mismatch")
    dpi=min(400,int(72*(20_000_000/max(1,page.width*page.height))**.5))
    if dpi<150:
        raise ValueError("template render too large")
    image=page.to_image(resolution=dpi).original
    scale=dpi/72
    tables=[]
    for section,centres in sections:
        ys=row_edges(centres)
        primary,crossings=word_cells(words,cuts,ys)
        # Re-read per-column crops instead of allowing an OCR token to span columns.
        alternative=[[None]*(len(cuts)-1) for _ in centres]
        confidence=[[None]*(len(cuts)-1) for _ in centres]
        errors=[]
        for j,cut in enumerate(zip(cuts,cuts[1:])):
            try:
                for i,(value,conf) in enumerate(ocr_column(image,cut,ys,scale)):
                    alternative[i][j]=value
                    confidence[i][j]=conf
            except Exception as e:
                errors.append({"column":j+1,"error":str(e)[:200]})
        tables.append(dict(rows=primary,method="source-bound-layout",header_status="unresolved",
                           bbox_pt=[cuts[0],ys[0],cuts[-1],ys[-1]],
                           template=name,section_hint=section,column_edges_pt=cuts,row_edges_pt=ys,
                           crossing_tokens=crossings,alternative_ocr=alternative,
                           alternative_confidence=confidence,alternative_errors=errors,
                           note="Raw page OCR is primary; cropped OCR is independent recognition, not approved data."))
    return tables
