#define NOMINMAX
#include <windows.h>
#include <mfapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <gdiplus.h>
#include <wrl/client.h>
#include <algorithm>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#pragma comment(lib, "mfplat")
#pragma comment(lib, "mfuuid")
#pragma comment(lib, "mfreadwrite")
#pragma comment(lib, "gdiplus")
#pragma comment(lib, "ole32")
using Microsoft::WRL::ComPtr;
using namespace Gdiplus;
constexpr int W=1280,H=720,bytes=W*H*4;
#define OK(call) do { HRESULT status=(call); if(FAILED(status)){ fprintf(stderr,"%08lx %s\n",status,#call);return 1;} } while(0)
Color ink(const std::string& color){return Color(255,stoi(color.substr(0,2),nullptr,16),
    stoi(color.substr(2,2),nullptr,16),stoi(color.substr(4,2),nullptr,16));}
std::wstring wide(const std::string& text){
    std::wstring out(text.size()+1,L'\0');
    MultiByteToWideChar(CP_UTF8,0,text.c_str(),-1,out.data(),int(out.size()));
    out.resize(wcslen(out.data()));
    return out;
}
// Decode the MP4 in presentation order. NV12 luma rows run top to bottom.
// The time ruler lives at the bottom and must advance with the presentation.
int verify(const wchar_t* filename,int fps,int frames){
    ComPtr<IMFSourceReader> reader;
    OK(MFCreateSourceReaderFromURL(filename,nullptr,&reader));
    constexpr DWORD channel=MF_SOURCE_READER_FIRST_VIDEO_STREAM;
    ComPtr<IMFMediaType> format;
    OK(MFCreateMediaType(&format));
    OK(format->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
    OK(format->SetGUID(MF_MT_SUBTYPE,MFVideoFormat_NV12));
    OK(reader->SetCurrentMediaType(channel,nullptr,format.Get()));
    ComPtr<IMFMediaType> actual;
    OK(reader->GetCurrentMediaType(channel,&actual));
    UINT32 w,h;
    OK(MFGetAttributeSize(actual.Get(),MF_MT_FRAME_SIZE,&w,&h));
    if(w!=W || h!=H) return 5;
    int n=0;
    for(;;){
        ComPtr<IMFSample> sample;
        LONGLONG when=0;
        DWORD flags=0;
        OK(reader->ReadSample(channel,0,nullptr,&flags,&when,&sample));
        if(flags&MF_SOURCE_READERF_ENDOFSTREAM) break;
        if(!sample || llabs(when-n*10000000LL/fps)>10000) return 6;
        if(n%fps==0){
            ComPtr<IMFMediaBuffer> buf;
            OK(sample->ConvertToContiguousBuffer(&buf));
            BYTE* p=nullptr;
            DWORD count;
            OK(buf->Lock(&p,nullptr,&count));
            int lit=0;
            if(count<W*H){buf->Unlock();return 7;}
            for(int i=0;i<W;i++)lit+=p[717*W+i]>130;
            OK(buf->Unlock());
            if(abs(lit-W*n/frames)>12){
                fprintf(stderr,"Time ruler mismatch on frame %d, lit=%d\n",n,lit);
                return 8;
            }
        }
        n++;
    }
    if(n!=frames)return 9;
    fprintf(stderr,"PASS decoded %d frames, timestamps, dimensions and time ruler\n",n);
    return 0;
}
int wmain(int argc,wchar_t** argv){
    if(argc!=3){fprintf(stderr,"Expected a frame file and an MP4 filename or --still.\n");return 1;}
    if(!wcscmp(argv[1],L"--verify")){
        OK(CoInitializeEx(nullptr,COINIT_MULTITHREADED));
        OK(MFStartup(MF_VERSION));
        auto result=verify(argv[2],20,3600);
        MFShutdown();
        CoUninitialize();
        return result;
    }
    std::ifstream in(argv[1]);
    int fps,frame=0,overlap=0;
    if(!(in>>fps) || fps<1 || fps>60) return 1;
    bool still=!wcscmp(argv[2],L"--still");
    GdiplusStartupInput startup;
    ULONG_PTR token;
    if(GdiplusStartup(&token,&startup,nullptr)!=Ok) return 2;
    OK(CoInitializeEx(nullptr,COINIT_MULTITHREADED));
    OK(MFStartup(MF_VERSION));
    ComPtr<IMFSinkWriter> writer;
    DWORD stream=0;
    if(!still){
        OK(MFCreateSinkWriterFromURL(argv[2],nullptr,nullptr,&writer));
        auto type=[&](IMFMediaType* t,GUID format){
            t->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video);
            t->SetGUID(MF_MT_SUBTYPE,format);
            t->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
            MFSetAttributeSize(t, MF_MT_FRAME_SIZE,W,H);
            MFSetAttributeRatio(t, MF_MT_FRAME_RATE,fps,1);
            MFSetAttributeRatio(t, MF_MT_PIXEL_ASPECT_RATIO,1,1);
        };
        ComPtr<IMFMediaType> enc,input;
        OK(MFCreateMediaType(&enc));
        type(enc.Get(),MFVideoFormat_H264);
        enc->SetUINT32(MF_MT_AVG_BITRATE,2300000);
        OK(writer->AddStream(enc.Get(),&stream));
        OK(MFCreateMediaType(&input));
        type(input.Get(),MFVideoFormat_RGB32);
        OK(writer->SetInputMediaType(stream,input.Get(),nullptr));
        OK(writer->BeginWriting());
    }
    std::vector<BYTE> pixels(bytes);
    Bitmap bmp(W,H,W*4,PixelFormat32bppRGB,pixels.data());
    Graphics g(&bmp);
    g.SetPageUnit(UnitPixel);
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit);
    std::string line;
    const CLSID png={0x557cf406,0x1a04,0x11d3,{0x9a,0x73,0,0,0xf8,0x1e,0xf3,0x2e}};
    while(std::getline(in,line)){
        if(line.empty()) continue;
        std::istringstream s(line);
        std::string op,hex;
        s>>op;
        if(op=="F"){
            g.Flush(FlushIntentionSync);
            if(still) {
                auto file=L"scene-"+std::to_wstring(frame+1)+L".png";
                if(bmp.Save(file.c_str(),&png)!=Ok) return 3;
            } else {
                ComPtr<IMFMediaBuffer> buf;
                ComPtr<IMFSample> sample;
                OK(MFCreateMemoryBuffer(bytes,&buf));
                BYTE* p=nullptr;
                OK(buf->Lock(&p,nullptr,nullptr));
                for(int y=0;y<H;++y)
                    memcpy(p+4*W*y,pixels.data()+4*W*(H-y-1),4*W);
                OK(buf->Unlock());
                OK(buf->SetCurrentLength(bytes));
                OK(MFCreateSample(&sample));
                OK(sample->AddBuffer(buf.Get()));
                auto clock=[&](int f){return f*10000000LL/fps;};
                OK(sample->SetSampleTime(clock(frame)));
                OK(sample->SetSampleDuration(clock(frame+1)-clock(frame)));
                OK(writer->WriteSample(stream,sample.Get()));
            }
            ++frame;
            if(frame%(fps*15)==0) std::cerr<<frame/fps<<" s encoded\n";
            continue;
        }
        float x,y,a,b,c;
        s>>hex>>x>>y;
        auto col=ink(hex);
        SolidBrush brush(col);
        if(op=="R"){
            s>>a>>b;
            g.FillRectangle(&brush,x,y,a,b);
        }else if(op=="L"){
            s>>a>>b>>c;
            Pen pen(col,c);
            g.DrawLine(&pen,x,y,a,b);
        }else if(op=="O"){
            s>>a;
            g.FillEllipse(&brush,x-a,y-a,2*a,2*a);
        }else if(op=="T"){
            int style,align;
            std::string value;
            s>>a>>style>>align>>b;
            s.get();
            std::getline(s,value);
            std::wstring str=wide(value);
            Font font(style==2?L"Consolas":L"Arial",a,style==1?FontStyleBold:FontStyleRegular,UnitPixel);
            StringFormat fmt(StringFormat::GenericTypographic());
            fmt.SetFormatFlags(StringFormatFlagsNoWrap|StringFormatFlagsNoClip);
            RectF size;
            g.MeasureString(str.c_str(),-1,&font,PointF(0.f,0.f),&fmt,&size);
            if(size.Width>b+2 && ++overlap<30)
                std::cerr<<frame<<" "<<size.Width<<"/"<<b<<" "<<value<<"\n";
            g.DrawString(str.c_str(),-1,&font,
                PointF(x-size.Width*(align/2.f),y-size.Height/2.f),&fmt,&brush);
        }else return 4;
    }
    if(writer) OK(writer->Finalize());
    std::cerr<<frame<<" frames. "<<overlap<<" width warnings\n";
    writer.Reset();
    if(!still && verify(argv[2],fps,frame)) return 10;
    MFShutdown();
    CoUninitialize();
    return frame && !overlap?0:1;
}
