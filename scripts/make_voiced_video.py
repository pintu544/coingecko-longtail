#!/usr/bin/env python3
"""Build docs/longtail-demo-voiced.mp4: slides re-timed to ElevenLabs narration.
Key + voice id fetched from Doppler muse/dev at runtime; never printed/stored."""
import json, pathlib, subprocess, sys, urllib.request
ROOT = pathlib.Path.home() / "workspace/coingecko-longtail"
WORK = pathlib.Path("/tmp/longtail-voiced"); WORK.mkdir(parents=True, exist_ok=True)
DOPPLER = str(pathlib.Path.home() / "workspace/custom-connectors/custom.doppler/bin/doppler.py")
SLIDES = [
 ("LongTail Risk Radar","Solana liquidity risk, scored live.\nTrending + new pools, 0-100 risk.\nSlide demo (voiced narration).",
  "LongTail Risk Radar. Solana liquidity risk, scored live. Trending and new pools get a zero to one hundred risk score. This is a slide demo with narration."),
 ("Live CoinGecko data","GeckoTerminal public API by default\nCoinGecko Analyst/Pro key-ready\n(sessionStorage, header only)\nSAMPLE fixture labelled on failure",
  "Live data comes from the GeckoTerminal public API, part of the CoinGecko team. Paste a CoinGecko Analyst key in Data settings and it switches to the CoinGecko Onchain API. If a fetch fails, sample data is labelled everywhere, never passed off as live."),
 ("Risk score, explained","Reserve depth, turnover, FDV/reserve\nAge, buy/sell imbalance, price extremity\nEvery factor shown per pool",
  "Each pool is scored on reserve depth, turnover, fully diluted value over reserve, age, buy sell imbalance, and price extremity. Open any pool and every factor is explained. No black box."),
 ("Cohorts + alerts","Reserve-depth-by-age cohorts\nThin reserve / extreme move alerts\nWatchlist + Markdown report",
  "Cohorts compare reserve depth by pool age, with the selection bias disclosed on screen. Alerts flag thin reserves and extreme moves. Watchlist pools, then copy a Markdown report with the headline insight."),
 ("Honestly","Heuristic weights, untested\nNot predictions, not financial advice\nSnapshot, not survival history",
  "Honestly: the weights are untested heuristics. High mostly means new, thin, and volatile. This is not a prediction and not financial advice, and the cohort view is a snapshot, not survival history."),
 ("Try it","coingecko-longtail.vercel.app\ngithub.com/pintu544/coingecko-longtail\nStatic. Tests 8/8.",
  "Try it at coingecko-longtail dot vercel dot app. Code at github dot com slash pintu544 slash coingecko-longtail. Static site, eight of eight tests passing."),
]
def doppler_get(name):
    out = subprocess.check_output([sys.executable, DOPPLER, "get", name, "--project", "muse", "--config", "dev"], text=True)
    data = json.loads(out)
    def find(o):
        if isinstance(o, str) and len(o) > 8: return o
        if isinstance(o, dict):
            for k in ("computed", "raw", "value"):
                if k in o:
                    r = find(o[k])
                    if r: return r
            for v in o.values():
                r = find(v)
                if r: return r
        return None
    v = find(data.get("value", data))
    if not v: raise SystemExit(f"could not parse {name}")
    return v
def http(method, url, key, body=None):
    req = urllib.request.Request(url, method=method,
        data=json.dumps(body).encode() if body else None,
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    with urllib.request.urlopen(req, timeout=120) as r: return r.read()
def duration(p):
    return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",str(p)], text=True))
def main():
    key = doppler_get("ELEVENLABS_API_KEY"); saved = doppler_get("ELEVENLABS_VOICE_ID")
    voices = json.loads(http("GET", "https://api.elevenlabs.io/v1/voices", key))["voices"]
    sarah = next((v for v in voices if v["name"].lower().startswith("sarah")), None)
    voice_id = sarah["voice_id"] if sarah else saved
    print("voice:", sarah["name"] if sarah else "saved")
    from PIL import Image, ImageDraw, ImageFont
    F="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"; FR="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    segs=[]
    for i,(title,body,text) in enumerate(SLIDES):
        im=Image.new("RGB",(1280,720),(11,15,20)); d=ImageDraw.Draw(im)
        d.text((70,60),title,font=ImageFont.truetype(F,54),fill=(34,197,94)); y=180
        for ln in body.split("\n"):
            d.text((70,y),ln,font=ImageFont.truetype(FR,32),fill=(229,231,235)); y+=50
        d.text((70,660),"LongTail Risk Radar - CoinGecko x Superteam | Slide demo (voiced narration)",font=ImageFont.truetype(FR,20),fill=(148,163,184))
        png=WORK/f"{i:02d}.png"; im.save(png)
        mp3=WORK/f"{i:02d}.mp3"
        if not mp3.exists() or mp3.stat().st_size < 1000:
            mp3.write_bytes(http("POST", f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}", key,
                {"text":text,"model_id":"eleven_multilingual_v2","voice_settings":{"stability":0.5,"similarity_boost":0.75}}))
        dur=duration(mp3)/1.15+0.6; seg=WORK/f"seg{i:02d}.mp4"
        subprocess.check_call(["ffmpeg","-y","-loop","1","-i",str(png),"-i",str(mp3),
            "-filter_complex","[1:a]atempo=1.15,apad=pad_dur=0.6[a]","-map","0:v","-map","[a]",
            "-t",f"{dur:.3f}","-r","30","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-ar","48000","-ac","1",str(seg)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        segs.append(seg); print(i,title,f"{dur:.1f}s")
    lst=WORK/"list.txt"; lst.write_text("".join(f"file '{s}'\n" for s in segs))
    raw=WORK/"raw.mp4"
    subprocess.check_call(["ffmpeg","-y","-f","concat","-safe","0","-i",str(lst),"-c","copy",str(raw)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    out=ROOT/"docs/longtail-demo-voiced.mp4"
    subprocess.check_call(["ffmpeg","-y","-i",str(raw),"-c:v","copy","-af","loudnorm=I=-16:TP=-1.5:LRA=11","-c:a","aac","-ar","48000","-ac","1",str(out)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    print("output",out,f"{duration(out):.1f}s",out.stat().st_size)
if __name__=="__main__": main()
