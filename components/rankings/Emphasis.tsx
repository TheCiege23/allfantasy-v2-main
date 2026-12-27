import { Fragment } from 'react'

/**
 * A sentence whose bold words are marked `**like this**`, so a translator moves them with the sentence
 * instead of the code gluing translated pieces together. The nth bold run takes the nth class (the last
 * class repeats).
 */
export function Emphasis({ text, className }: { text: string; className: string | string[] }) {
  const classes = Array.isArray(className) ? className : [className]
  return (
    <>
      {text.split('**').map((part, i) =>
        i % 2 === 1 ? (
          <strong key={i} className={classes[Math.min((i - 1) / 2, classes.length - 1)]}>
            {part}
          </strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  )
}
