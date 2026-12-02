using System;
using System.Collections.Generic;

namespace Danamotors.Hhdc.Device
{
    /// <summary>
    /// Walking a count sheet, as the legacy HHDC count screen did after "Part Wise" or "Bin Location Wise": the handheld
    /// asks for one part at a time instead of the checker finding their own way.
    ///   Part wise: the sheet's parts in sheet order (the server sends a sheet in part order, or in bin order for a
    ///   bin-range sheet), skipping those counted in any bin. A part listed in several bins is offered bin by bin
    ///   (legacy "check/pick this part from its other Bin Locations?") through OtherBins.
    ///   Bin wise: the parts of one bin in sheet order, skipping those counted in that bin, so a part in several bins is
    ///   asked for in each; when the bin is done the next bin with parts left follows (NextBin).
    /// Counted parts drop out at once: what is done is worked out from the entries at every step, never stored, so a
    /// count saved any other way (Find, a free scan, an edit) is seen. No UI in here.
    /// </summary>
    public sealed class SheetWalk
    {
        readonly CountSession session;
        /// <summary>Bin wise: the bin being walked (as on the sheet); empty when walking part wise.</summary>
        public readonly string Bin;
        readonly int[] binLines;
        int at = -1;   // index into the walk: a sheet line (part wise) or a position in binLines (bin wise)

        SheetWalk(CountSession session, string bin)
        {
            this.session = session;
            Bin = bin ?? "";
            binLines = Bin.Length > 0 ? session.LinesInBin(Bin) : null;
        }

        /// <summary>Part wise, from the first part with no count.</summary>
        public static SheetWalk PartWise(CountSession session)
        {
            SheetWalk w = new SheetWalk(session, "");
            w.Next();
            return w;
        }

        /// <summary>Bin wise in this bin, from its first part with no count there.</summary>
        public static SheetWalk InBin(CountSession session, string bin)
        {
            if (Norm.Key(bin).Length == 0) throw new CountException("Choose a bin");
            SheetWalk w = new SheetWalk(session, Norm.Code(bin));
            w.Next();
            return w;
        }

        public bool BinWise { get { return Bin.Length > 0; } }
        int Size { get { return BinWise ? binLines.Length : session.LineCount; } }
        int LineOf(int pos) { return BinWise ? binLines[pos] : pos; }

        /// <summary>The sheet line asked for; -1 when nothing is left to count in the walk.</summary>
        public int Line { get { return at >= 0 && at < Size ? LineOf(at) : -1; } }

        public bool Done { get { return Line < 0; } }

        /// <summary>The part asked for (null when the walk is done).</summary>
        public SheetLine Target { get { return Line < 0 ? null : session.LineAt(Line); } }

        bool IsOpen(int pos, Dictionary<string, bool> counted)
        {
            int line = LineOf(pos);
            string p = Norm.Key(session.LinePart(line));
            return BinWise ? !counted.ContainsKey(Norm.Key(Bin) + "|" + p) : !counted.ContainsKey(p);
        }

        /// <summary>
        /// On to the next part with no count, after the one asked for, wrapping round to the start (skipped parts come
        /// back). Stays on the part asked for when it is the only one left. False when everything is counted.
        /// </summary>
        public bool Next() { return Step(1); }

        /// <summary>Back to the previous part with no count, wrapping round.</summary>
        public bool Previous() { return Step(-1); }

        bool Step(int dir)
        {
            int n = Size;
            if (n == 0) { at = -1; return false; }
            Dictionary<string, bool> counted = session.CountedKeys();
            int from = at < 0 ? (dir > 0 ? -1 : 0) : at;
            for (int k = 1; k <= n; k++)
            {
                int pos = ((from + dir * k) % n + n) % n;
                if (IsOpen(pos, counted)) { at = pos; return true; }
            }
            at = -1;
            return false;
        }

        /// <summary>Parts left in the walk: with no count at all (part wise) or none in this bin (bin wise).</summary>
        public int Left
        {
            get
            {
                if (!BinWise) return session.UncountedLines;
                Dictionary<string, bool> counted = session.CountedKeys();
                int left = 0;
                for (int pos = 0; pos < binLines.Length; pos++) if (IsOpen(pos, counted)) left++;
                return left;
            }
        }

        /// <summary>Parts in the walk: the sheet's (part wise) or the bin's (bin wise).</summary>
        public int Total { get { return Size; } }

        /// <summary>The bin to count the part asked for in: the walked bin, else the first of its sheet bins with no count of it yet.</summary>
        public string TargetBin
        {
            get
            {
                if (BinWise) return Bin;
                if (Line < 0) return "";
                List<string> open = OtherBins("");
                if (open.Count > 0) return open[0];
                string[] all = SheetBins(Line);
                return all.Length > 0 ? all[0] : "";
            }
        }

        /// <summary>
        /// The part asked for is also listed in these bins and has no count in them (legacy "check this part from its
        /// other Bin Locations?"). Part wise only; bin wise each bin is walked on its own.
        /// </summary>
        public List<string> OtherBins(string except)
        {
            List<string> list = new List<string>();
            if (BinWise || Line < 0) return list;
            Dictionary<string, bool> counted = session.CountedKeys();
            string p = Norm.Key(session.LinePart(Line));
            foreach (string b in SheetBins(Line))
                if (!Norm.SameBin(b, except) && !counted.ContainsKey(Norm.Key(b) + "|" + p)) list.Add(b);
            return list;
        }

        string[] SheetBins(int line)
        {
            List<string> bins = new List<string>();
            foreach (string b in session.LineBins(line).Split('/'))
            {
                string c = Norm.Code(b);
                if (c.Length > 0) bins.Add(c);
            }
            return bins.ToArray();
        }

        /// <summary>True when the part (scanned or typed, label suffix removed) is the part asked for.</summary>
        public bool IsTarget(string partNumber)
        {
            return Line >= 0 && Norm.Key(Norm.PartFromScan(partNumber)) == Norm.Key(session.LinePart(Line));
        }

        /// <summary>
        /// Bin wise, once the bin is done: the next bin in binOrder (the sheet's bins as the bin list shows them) that still
        /// has a part with no count in it, wrapping round; empty when every bin is done. One pass over the sheet.
        /// </summary>
        public string NextBin(IList<string> binOrder)
        {
            Dictionary<string, bool> counted = session.CountedKeys();
            Dictionary<string, bool> open = new Dictionary<string, bool>();
            for (int i = 0; i < session.LineCount; i++)
            {
                string bins = session.LineBins(i);
                if (bins.Length == 0) continue;
                string p = Norm.Key(session.LinePart(i));
                foreach (string b in bins.Split('/'))
                {
                    string k = Norm.Key(b);
                    if (k.Length > 0 && !counted.ContainsKey(k + "|" + p)) open[k] = true;
                }
            }
            int start = 0;
            for (int i = 0; i < binOrder.Count; i++) if (Norm.SameBin(binOrder[i], Bin)) { start = i + 1; break; }
            for (int k = 0; k < binOrder.Count; k++)
            {
                string b = binOrder[(start + k) % binOrder.Count];
                if (open.ContainsKey(Norm.Key(b))) return b;
            }
            return "";
        }
    }
}
