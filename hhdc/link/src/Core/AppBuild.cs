using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;

namespace Danamotors.Hhdc.Link
{
    /// <summary>
    /// The build version stamped in a Kia Motors Handheld exe (build.ps1: yyyy.M.d.HHmm), read on the PC without
    /// loading the app. A station uses it so it never puts an older app over a newer one (2026-12-07: the installed
    /// tray kept swapping a 23 Nov app back over the 1 Dec one, because it only checked whether the files differed).
    /// </summary>
    public static class AppBuild
    {
        static readonly Dictionary<string, Version> cache = new Dictionary<string, Version>();
        static readonly object gate = new object();

        /// <summary>The exe's version, or null when it has none (not an assembly, or unreadable).</summary>
        public static Version VersionOf(byte[] exe)
        {
            if (exe == null || exe.Length == 0) return null;
            string key = StationCycle.Hash(exe);
            lock (gate)
            {
                Version known;
                if (cache.TryGetValue(key, out known)) return known;
                Version v = Read(exe);
                if (cache.Count > 20) cache.Clear();
                cache[key] = v;
                return v;
            }
        }

        // GetAssemblyName reads the metadata only: nothing is loaded into the process, so the station can check every dock.
        static Version Read(byte[] exe)
        {
            string file = Path.Combine(Path.GetTempPath(), "kmhh-version-" + Guid.NewGuid().ToString("N") + ".exe");
            try
            {
                File.WriteAllBytes(file, exe);
                Version v = AssemblyName.GetAssemblyName(file).Version;
                // 0.0.0.0 is an exe built without a version stamp: no better than none.
                return v == null || v == new Version(0, 0, 0, 0) ? null : v;
            }
            catch (BadImageFormatException) { return null; }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
            finally
            {
                try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
            }
        }

        /// <summary>
        /// What the station reports as its version: "2026.12.07.1630 app 2026.12.7.1630", so the web Handheld page shows
        /// which app each station hands out. At most 40 characters (the server refuses longer).
        /// </summary>
        public static string StationVersion(string linkVersion, byte[] bundledApp)
        {
            Version v = VersionOf(bundledApp);
            string s = v == null ? linkVersion : linkVersion + " app " + v;
            return s.Length > 40 ? s.Substring(0, 40) : s;
        }
    }
}
