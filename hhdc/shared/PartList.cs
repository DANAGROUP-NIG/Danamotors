using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace Danamotors.Hhdc
{
    /// <summary>
    /// Every part number in Part Master, so the picking screen can refuse a code that is no part (legacy HHDC "Part not
    /// found."; it kept the part table on the device). The station writes it to the handheld (parts.txt next to the app)
    /// whenever the server's version differs. One part per line, kept as Norm.Key (letters and digits, upper case) in
    /// ordinal order, so the device finds a part by binary search without building a hash table of 35,000 strings:
    ///   DMPARTS TAB 1
    ///   version TAB (the server's version)
    ///   count TAB (n)
    ///   (n part keys)
    ///   END TAB (n)
    /// A file cut short by a dropped USB link has no END line and is not used.
    /// </summary>
    public sealed class PartList
    {
        public const int FormatVersion = 1;
        public const string FileName = "parts.txt";

        public string Version = "";
        readonly List<string> keys;

        public PartList(string version, IEnumerable<string> partNumbers)
        {
            Version = version ?? "";
            keys = new List<string>();
            foreach (string p in partNumbers)
            {
                string k = Norm.Key(p);
                if (k.Length > 0) keys.Add(k);
            }
            keys.Sort(StringComparer.Ordinal);
            // Two part numbers that differ only by spacing or case share a key: keep it once.
            for (int i = keys.Count - 1; i > 0; i--) if (keys[i] == keys[i - 1]) keys.RemoveAt(i);
        }

        PartList(string version, List<string> sortedKeys)
        {
            Version = version;
            keys = sortedKeys;
        }

        public int Count { get { return keys.Count; } }

        /// <summary>True when the scanned code (label suffix removed) is a part in Part Master.</summary>
        public bool Has(string partNumber)
        {
            string k = Norm.Key(partNumber);
            return k.Length > 0 && keys.BinarySearch(k, StringComparer.Ordinal) >= 0;
        }

        public static string DevicePath(string root)
        {
            return root.TrimEnd('\\') + "\\" + FileName;
        }

        public string Serialize()
        {
            StringBuilder b = new StringBuilder(keys.Count * 12 + 64);
            b.Append("DMPARTS\t").Append(FormatVersion).Append('\n');
            b.Append("version\t").Append(Esc.Escape(Version)).Append('\n');
            b.Append("count\t").Append(keys.Count).Append('\n');
            foreach (string k in keys) b.Append(k).Append('\n');
            b.Append("END\t").Append(keys.Count).Append('\n');
            return b.ToString();
        }

        public static PartList Parse(string text)
        {
            return Parse(new StringReader(text ?? ""), false);
        }

        /// <summary>The version on the first lines only (the station compares it with the server's).</summary>
        public static string ReadVersion(TextReader r)
        {
            return Parse(r, true).Version;
        }

        static PartList Parse(TextReader r, bool versionOnly)
        {
            string first = r.ReadLine();
            if (first == null || first.TrimEnd('\r') != "DMPARTS\t" + FormatVersion)
                throw new SheetFormatException("Not a Danamotors part list (or a newer version)");
            string version = "";
            int declared = -1, ended = -1;
            List<string> keys = new List<string>();
            bool sorted = true;
            string row;
            while ((row = r.ReadLine()) != null)
            {
                row = row.TrimEnd('\r');
                if (row.Length == 0) continue;
                int tab = row.IndexOf('\t');
                if (tab < 0)
                {
                    if (keys.Count > 0 && string.CompareOrdinal(keys[keys.Count - 1], row) >= 0) sorted = false;
                    keys.Add(row);
                    continue;
                }
                string key = row.Substring(0, tab), value = row.Substring(tab + 1);
                if (key == "version") { version = Esc.Unescape(value); if (versionOnly) return new PartList(version, keys); }
                else if (key == "count") Num.TryInt(value, out declared);
                else if (key == "END") { if (!Num.TryInt(value, out ended)) throw new SheetFormatException("Bad end line"); }
            }
            if (ended < 0) throw new SheetFormatException("The part list is incomplete (it was cut short)");
            if (ended != keys.Count || (declared >= 0 && declared != keys.Count)) throw new SheetFormatException("The part list is damaged");
            if (!sorted) { keys.Sort(StringComparer.Ordinal); }
            return new PartList(version, keys);
        }
    }
}
