import { Card, CardContent } from "@/components/ui/card";
import type { StaffGuide } from "../lib/staff-guides";
import { textParts } from "../lib/help.logic";

function GuideText({ text }: { text: string }) {
  return (
    <>
      {textParts(text).map((part, index) =>
        part.strong ? (
          <strong key={index} className="font-semibold text-foreground">
            {part.text}
          </strong>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/** One role's guide: a summary, then sections of numbered steps and points. Prints on its own. */
export function GuideContent({ guide }: { guide: StaffGuide }) {
  return (
    <Card className="print:border-0 print:shadow-none">
      <CardContent className="space-y-6 p-5 sm:p-6 print:p-0">
        <header className="space-y-1">
          <p className="hidden text-xs font-medium uppercase tracking-wider text-muted-foreground print:block">Dana Motors quick guide</p>
          <h2 className="text-lg font-semibold text-foreground">{guide.title}</h2>
          <p className="text-sm text-muted-foreground">{guide.summary}</p>
        </header>
        {guide.sections.map((section) => (
          <section key={section.heading} className="space-y-2 break-inside-avoid">
            <h3 className="text-base font-semibold text-foreground">{section.heading}</h3>
            {section.intro && <p className="text-sm text-muted-foreground">{section.intro}</p>}
            {section.steps && (
              <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground marker:font-semibold marker:text-foreground">
                {section.steps.map((step) => (
                  <li key={step} className="pl-1">
                    <GuideText text={step} />
                  </li>
                ))}
              </ol>
            )}
            {section.points && (
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
                {section.points.map((point) => (
                  <li key={point} className="pl-1">
                    <GuideText text={point} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
