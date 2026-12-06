using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class AudioControl
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class DeviceEnumerator {}
    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        [PreserveSig] int EnumAudioEndpoints(int flow, uint mask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr callback);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr callback);
    }
    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, uint context, IntPtr activation, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
        [PreserveSig] int OpenPropertyStore(uint access, out IntPtr properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out uint state);
    }
    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        [PreserveSig] int RegisterControlChangeNotify(IAudioEndpointVolumeCallback callback);
        [PreserveSig] int UnregisterControlChangeNotify(IAudioEndpointVolumeCallback callback);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float level, ref Guid context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig] int GetMasterVolumeLevel(out float level);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel,float level,ref Guid context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel,float level,ref Guid context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel,out float level);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel,out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, ref Guid context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
        [PreserveSig] int GetVolumeStepInfo(out uint step,out uint count);
        [PreserveSig] int VolumeStepUp(ref Guid context);
        [PreserveSig] int VolumeStepDown(ref Guid context);
        [PreserveSig] int QueryHardwareSupport(out uint mask);
        [PreserveSig] int GetVolumeRange(out float min,out float max,out float step);
    }
    [Guid("657804FA-D6AD-4496-8A60-352752AF4F89"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown), ComVisible(true)]
    public interface IAudioEndpointVolumeCallback { [PreserveSig] int OnNotify(IntPtr data); }
    [StructLayout(LayoutKind.Sequential)] struct Notification { public Guid Context; public int Muted; public float Volume; public uint Channels; }
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    sealed class Callback : IAudioEndpointVolumeCallback {
        readonly int generation;
        public Callback(int value) { generation=value; }
        public int OnNotify(IntPtr data) {
            Notification value=(Notification)Marshal.PtrToStructure(data,typeof(Notification));
            string at=DateTime.UtcNow.ToString("o");
            ThreadPool.QueueUserWorkItem(delegate {
                lock (Gate) {
                    if (closed || generation!=deviceGeneration) return;
                    Publish(new { @event="audioObservation", at=at, source=value.Context==Context ? "application" : "external", muted=value.Muted!=0, volume=(int)Math.Round(value.Volume*100), device=deviceGeneration });
                    try { Refresh("notification"); } catch(Exception error) { Failure(error); Unavailable(); }
                }
            });
            return 0;
        }
    }
    static readonly object Gate=new object();
    static Guid Context=new Guid("8BB85E49-6E99-4A78-9C8A-7E397FEC1342");
    static IAudioEndpointVolume endpoint;
    static Callback callback;
    static string deviceId;
    static int deviceGeneration;
    static int revision;
    static bool muted, available, closed;
    static int volume;
    static Action<object> Publish=delegate {};
    static Timer timer;
    static int lastFailure;
    static DateTime lastFailureAt=DateTime.MinValue;
    static void Failure(Exception error) {
        if (error.HResult==lastFailure && (DateTime.UtcNow-lastFailureAt).TotalSeconds<60) return;
        lastFailure=error.HResult; lastFailureAt=DateTime.UtcNow;
        Publish(new { @event="audioObservation", at=DateTime.UtcNow.ToString("o"), source="failure", code=error.HResult });
    }
    static void Check(int result) { if (result<0) Marshal.ThrowExceptionForHR(result); }
    static void Detach() {
        if (endpoint!=null) { try { endpoint.UnregisterControlChangeNotify(callback); } catch {} Marshal.ReleaseComObject(endpoint); }
        endpoint=null; callback=null; deviceId=null;
    }
    static object State(bool applied) { return new { available=available, muted=muted, volume=volume, revision=revision, applied=applied }; }
    static void Unavailable() {
        Detach();
        if (available) { available=false; revision++; Publish(new { @event="audio", state=State(false), source="unavailable", device=deviceGeneration }); }
    }
    static void Refresh(string source) {
        IMMDeviceEnumerator enumerator=null; IMMDevice device=null;
        try {
            enumerator=(IMMDeviceEnumerator)new DeviceEnumerator();
            Check(enumerator.GetDefaultAudioEndpoint(0,1,out device));
            string id; Check(device.GetId(out id));
            bool changed=endpoint==null || id!=deviceId;
            if (changed) {
                Detach();
                object activated; Guid iid=typeof(IAudioEndpointVolume).GUID;
                Check(device.Activate(ref iid,23,IntPtr.Zero,out activated));
                endpoint=(IAudioEndpointVolume)activated; deviceId=id; deviceGeneration++;
                callback=new Callback(deviceGeneration); Check(endpoint.RegisterControlChangeNotify(callback));
            }
            bool actualMute; float actualVolume;
            Check(endpoint.GetMute(out actualMute)); Check(endpoint.GetMasterVolumeLevelScalar(out actualVolume));
            int percent=(int)Math.Round(actualVolume*100);
            if (changed || !available || muted!=actualMute || volume!=percent) {
                muted=actualMute; volume=percent; available=true; revision++;
                Publish(new { @event="audio", state=State(false), source=changed ? "device" : source, device=deviceGeneration });
            }
        } finally { if (device!=null) Marshal.ReleaseComObject(device); if (enumerator!=null) Marshal.ReleaseComObject(enumerator); }
    }
    public static void Initialize(Action<object> publish) {
        lock (Gate) {
            if (timer!=null) return;
            Publish=publish;
            timer=new Timer(delegate { lock(Gate) { if (closed) return; try { Refresh("poll"); } catch(Exception error) { Failure(error); Unavailable(); } } },null,1000,1000);
        }
    }
    public static object Read() {
        lock (Gate) { try { Refresh("read"); } catch(Exception error) { Failure(error); Unavailable(); } return State(false); }
    }
    public static object SetMute(bool requested, int expectedRevision) {
        lock (Gate) {
            try {
                Refresh("read");
                if (!available) throw new ControlException("电脑没有可用的默认音频输出设备。");
                if (expectedRevision!=revision) return State(false);
                Check(endpoint.SetMute(requested,ref Context));
                Refresh("application");
                return State(true);
            } catch(ControlException) { throw; }
            catch(Exception error) {
                Failure(error);
                Unavailable(); throw new ControlException("无法设置电脑静音，请检查默认音频输出设备并查看本机诊断日志。");
            }
        }
    }
    public static void Close() { lock(Gate) { closed=true; if (timer!=null) timer.Dispose(); Detach(); } }
}
