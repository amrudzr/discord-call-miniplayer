param(
  [Parameter(Mandatory = $true)]
  [Int64]$Hwnd,
  [ValidateSet("pin", "unpin", "status")]
  [string]$Action = "pin"
)

$ErrorActionPreference = "Stop"

$source = @"
using System;
using System.Runtime.InteropServices;

public static class VirtualDesktopPinHelper {
    private static readonly Guid CLSID_ImmersiveShell = new Guid("C2F03A33-21F5-47FA-B4BB-156362A2F239");
    private static readonly Guid CLSID_VirtualDesktopPinnedApps = new Guid("B5A399E7-1C87-46B8-88E9-FC5747B171BD");
    private static readonly Guid IID_IApplicationViewCollection = new Guid("1841C6D7-4F9D-42C0-AF41-8747538F10E5");
    private static readonly Guid IID_IVirtualDesktopPinnedApps = new Guid("4CE81583-1E4C-4632-A621-07A53543148F");

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("6D5140C1-7436-11CE-8034-00AA006009FA")]
    private interface IServiceProvider10 {
        [return: MarshalAs(UnmanagedType.IUnknown)]
        object QueryService(ref Guid service, ref Guid riid);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("1841C6D7-4F9D-42C0-AF41-8747538F10E5")]
    private interface IApplicationViewCollection {
        int GetViews(out IntPtr array);
        int GetViewsByZOrder(out IntPtr array);
        int GetViewsByAppUserModelId(string id, out IntPtr array);
        int GetViewForHwnd(IntPtr hwnd, [MarshalAs(UnmanagedType.IUnknown)] out object view);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("4CE81583-1E4C-4632-A621-07A53543148F")]
    private interface IVirtualDesktopPinnedApps {
        [return: MarshalAs(UnmanagedType.Bool)]
        bool IsAppIdPinned([MarshalAs(UnmanagedType.LPWStr)] string appId);
        void PinAppID([MarshalAs(UnmanagedType.LPWStr)] string appId);
        void UnpinAppID([MarshalAs(UnmanagedType.LPWStr)] string appId);
        [return: MarshalAs(UnmanagedType.Bool)]
        bool IsViewPinned([MarshalAs(UnmanagedType.IUnknown)] object applicationView);
        void PinView([MarshalAs(UnmanagedType.IUnknown)] object applicationView);
        void UnpinView([MarshalAs(UnmanagedType.IUnknown)] object applicationView);
    }

    private static void SafeRelease(object comObj) {
        if (comObj != null && Marshal.IsComObject(comObj)) {
            try {
                Marshal.FinalReleaseComObject(comObj);
            } catch {
                // ignore
            }
        }
    }

    public static string Execute(long hwndVal, string action) {
        IServiceProvider10 shell = null;
        IApplicationViewCollection viewCollection = null;
        IVirtualDesktopPinnedApps pinnedApps = null;
        object view = null;

        try {
            IntPtr hwnd = new IntPtr(hwndVal);
            Type shellType = Type.GetTypeFromCLSID(CLSID_ImmersiveShell);
            shell = (IServiceProvider10)Activator.CreateInstance(shellType);

            Guid svcView = IID_IApplicationViewCollection;
            Guid iidView = IID_IApplicationViewCollection;
            viewCollection = (IApplicationViewCollection)shell.QueryService(ref svcView, ref iidView);

            Guid svcPinned = CLSID_VirtualDesktopPinnedApps;
            Guid iidPinned = IID_IVirtualDesktopPinnedApps;
            pinnedApps = (IVirtualDesktopPinnedApps)shell.QueryService(ref svcPinned, ref iidPinned);

            int hr = viewCollection.GetViewForHwnd(hwnd, out view);
            if (hr != 0 || view == null) {
                return "NO_VIEW:" + hr;
            }

            if (action == "pin") {
                if (!pinnedApps.IsViewPinned(view)) {
                    pinnedApps.PinView(view);
                }
                return pinnedApps.IsViewPinned(view) ? "PINNED" : "PIN_FAILED";
            } else if (action == "unpin") {
                if (pinnedApps.IsViewPinned(view)) {
                    pinnedApps.UnpinView(view);
                }
                return pinnedApps.IsViewPinned(view) ? "UNPIN_FAILED" : "UNPINNED";
            } else {
                return pinnedApps.IsViewPinned(view) ? "PINNED" : "UNPINNED";
            }
        } finally {
            SafeRelease(view);
            SafeRelease(pinnedApps);
            SafeRelease(viewCollection);
            SafeRelease(shell);
        }
    }
    [STAThread]
    public static int Main(string[] args) {
        if (args == null || args.Length < 2) {
            Console.WriteLine("ERROR:INVALID_ARGS");
            return 0;
        }
        long hwndVal;
        if (!Int64.TryParse(args[0], out hwndVal)) {
            Console.WriteLine("ERROR:INVALID_HWND");
            return 0;
        }
        string action = args[1];
        if (action != "pin" && action != "unpin" && action != "status") {
            Console.WriteLine("ERROR:INVALID_ACTION");
            return 0;
        }
        try {
            Console.WriteLine(Execute(hwndVal, action));
        } catch (Exception ex) {
            Console.WriteLine("ERROR:" + ex.Message);
        }
        return 0;
    }
}
"@

try {
  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop | Out-Null
  $result = [VirtualDesktopPinHelper]::Execute($Hwnd, $Action)
  Write-Output $result
} catch {
  Write-Output ("ERROR:" + $_.Exception.Message)
  exit 0
}
