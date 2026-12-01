import { ScrollReveal } from "@/components/ui/motion";

export function TestimonialSection() {
  return (
    <section aria-label="Testimonial">
      <ScrollReveal className="max-w-4xl mx-auto text-center">
        <figure className="space-y-3">
          <blockquote className="text-2xl sm:text-4xl font-extrabold text-white leading-tight uppercase font-display">
            &ldquo;CineSpace replaced three tools. My clients approve faster, and every page looks like it came from a real studio.&rdquo;
          </blockquote>
          <figcaption className="text-sm text-[#aeaeb4] font-medium">— A filmmaker in Dubai</figcaption>
        </figure>
      </ScrollReveal>
    </section>
  );
}
