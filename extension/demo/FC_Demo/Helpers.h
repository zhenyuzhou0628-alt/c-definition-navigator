#ifndef DEMO_HELPERS_H
#define DEMO_HELPERS_H

#include "detail/ScaleConfig.h"

int demo_scale(int value);

static inline int header_gain(void)
{
    return DEMO_INLINE_GAIN;
}

#endif
