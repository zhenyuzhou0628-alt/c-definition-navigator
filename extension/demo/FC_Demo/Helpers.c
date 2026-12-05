#include "Helpers.h"

static int local_gain(void)
{
    return 5;
}

int demo_scale(int value)
{
    return value * local_gain();
}
